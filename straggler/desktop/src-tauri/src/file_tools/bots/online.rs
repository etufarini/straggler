//! Network requests originate only from saved, explicitly approved public inputs.
//! The search provider never receives a task, file, model output or reference text.
use super::*;
use crate::web_search::{registry, types::*};
use std::time::{Duration, Instant};
use url::Url;

#[derive(Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct Online {
    urls: Vec<String>,
    queries: Vec<String>,
    provider: Option<ProviderId>,
    #[serde(default)]
    sites: Vec<String>,
    limit: Option<usize>,
    engines: Vec<SearchEngine>,
    pub scheduled: bool,
    pub manual: bool,
}

fn public_url(value: &str) -> Result<Url> {
    let invalid = "Use a public HTTPS page without credentials, query parameters or fragments.";
    let url = Url::parse(value).map_err(|_| invalid)?;
    if value.len() > 1024
        || value.contains('\\')
        || value.trim() != value
        || value.chars().any(char::is_control)
        || validate_url(&url).is_err()
        || url.scheme() != "https"
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.domain().is_none_or(|host| {
            !host.contains('.')
                || host.ends_with('.')
                || host.ends_with(".localhost")
                || host.ends_with(".local")
        })
    {
        return Err(invalid.into());
    }
    Ok(url)
}

impl Online {
    fn accepts_site(&self, url: &Url) -> bool {
        self.sites.is_empty()
            || url.domain().is_some_and(|host| {
                self.sites
                    .iter()
                    .any(|site| host.eq_ignore_ascii_case(site))
            })
    }

    fn validate(&self) -> Result<()> {
        if self.limit.is_some_and(|limit| !(1..=5).contains(&limit)) {
            return Err("Choose a search limit from 1 to 5.".into());
        }
        if self.sites.len() > 32
            || self.sites.iter().any(|host| {
                host.len() > 253
                    || !host
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-'))
                    || public_url(&format!("https://{host}"))
                        .ok()
                        .is_none_or(|url| {
                            url.domain()
                                .is_none_or(|name| !name.eq_ignore_ascii_case(host))
                        })
            })
        {
            return Err(
                "Enter up to 32 host names such as docs.example.org, without paths or ports."
                    .into(),
            );
        }
        if self.urls.len() > 10 || self.queries.len() > 5 {
            return Err("Choose up to 10 pages and 5 search topics.".into());
        }
        for url in &self.urls {
            public_url(url)?;
        }
        if self
            .queries
            .iter()
            .any(|q| q.trim().is_empty() || q.len() > 512 || q.chars().any(char::is_control))
        {
            return Err("Enter a public search topic of up to 512 bytes per line.".into());
        }
        if !self.queries.is_empty() {
            if self.provider == Some(registry::default_provider()) && !self.engines.is_empty() {
                crate::web_search::providers::direct::validate_engines(&self.engines)?;
            } else if self.provider != Some(registry::tavily_provider()) || !self.engines.is_empty()
            {
                return Err("Choose a search service in Settings, then enable web search.".into());
            }
        }
        Ok(())
    }

    fn requests(&self) -> Result<BTreeMap<String, Request>> {
        let mut requests = BTreeMap::new();
        for url in &self.urls {
            let url = public_url(url)?;
            requests.insert(format!("page {url}"), Request::Page(url));
        }
        for query in &self.queries {
            let normalized = query
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
            requests
                .entry(format!("search {normalized}"))
                .or_insert_with(|| Request::Search(query.trim().to_owned()));
        }
        Ok(requests)
    }
}

enum Request {
    Page(Url),
    Search(String),
}

#[derive(Clone, Serialize, Deserialize)]
struct Entry {
    at: u64,
    documents: Vec<(String, String)>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub(super) struct Cache {
    entries: BTreeMap<String, Entry>,
    notice: String,
}
impl Cache {
    pub fn public(&self) -> Value {
        json!({"updated":self.entries.values().map(|item|item.at).min(),"notice":self.notice})
    }
    pub fn documents(&self) -> Vec<(String, String)> {
        let mut unique = BTreeMap::new();
        for entry in self.entries.values() {
            for (url, text) in &entry.documents {
                unique.entry(url.clone()).or_insert_with(|| text.clone());
            }
        }
        unique.into_iter().collect()
    }
}

impl Bot {
    pub(super) fn configure_online(&mut self, settings: Online) -> Result<()> {
        settings.validate()?;
        if self.online.provider != settings.provider
            || self.online.engines != settings.engines
            || self.online.sites != settings.sites
        {
            self.cache.entries.retain(|key, _| key.starts_with("page "));
        }
        let requests = settings.requests()?;
        self.cache
            .entries
            .retain(|key, _| requests.contains_key(key));
        if self.online != settings {
            self.cache.notice.clear();
        }
        self.online = settings;
        Ok(())
    }

    pub(super) async fn update_online(&mut self, runtime: &Runtime, force: bool) -> Result<()> {
        let requests = self.online.requests()?;
        if requests.is_empty() {
            return Ok(());
        }
        runtime.bot_stage("Updating knowledge")?;
        let deadline = Instant::now() + Duration::from_secs(30);
        let mut errors = std::collections::BTreeSet::new();
        let mut requests: Vec<_> = requests.into_iter().collect();
        // New topics first, then the oldest. A small budget should not keep
        // refreshing the same topics when others are still waiting.
        requests.sort_by_key(|(key, _)| self.cache.entries.get(key).map(|entry| entry.at));
        let mut remaining = self.online.limit.unwrap_or(5);
        for (key, request) in requests {
            if !force
                && self.cache.entries.get(&key).is_some_and(|entry| {
                    let ttl = if entry.documents.is_empty() {
                        1_800_000
                    } else {
                        86_400_000
                    };
                    timestamp_millis()
                        .checked_sub(entry.at)
                        .is_some_and(|elapsed| elapsed < ttl)
                })
            {
                continue;
            }
            if matches!(request, Request::Search(_)) {
                if remaining == 0 {
                    errors.insert("search limit reached");
                    continue;
                }
                remaining -= 1;
            }
            let token = runtime.ready_for_bot().await?;
            if Instant::now() >= deadline {
                errors.insert("timeout");
                break;
            }
            let result = tokio::select! {
                biased;
                _ = token.cancelled() => {
                    runtime.ready_for_bot().await?;
                    errors.insert("interrupted");
                    break;
                },
                result = tokio::time::timeout_at(
                    deadline.into(), self.online.retrieve(runtime, request, deadline)
                ) => result,
            };
            match result {
                Ok(Ok(documents)) => {
                    self.cache.entries.insert(
                        key,
                        Entry {
                            at: timestamp_millis(),
                            documents,
                        },
                    );
                }
                Ok(Err(reason)) => {
                    errors.insert(reason);
                }
                Err(_) => {
                    errors.insert("timeout");
                    break;
                }
            }
        }
        self.cache.notice = if errors.is_empty() {
            String::new()
        } else {
            format!("Some online sources could not refresh ({}). Using available references, which may be outdated.",errors.into_iter().collect::<Vec<_>>().join(", "))
        };
        Ok(())
    }
}

impl Online {
    async fn retrieve(
        &self,
        runtime: &Runtime,
        request: Request,
        deadline: Instant,
    ) -> std::result::Result<Vec<(String, String)>, &'static str> {
        let service = &runtime.web_search;
        match request {
            Request::Page(url) => {
                let page = service.reference_page(&url).await.map_err(|e| e.kind())?;
                if page.markdown.trim().is_empty() {
                    return Err("empty page");
                }
                Ok(vec![(
                    page.url.to_string(),
                    page.markdown.chars().take(8192).collect(),
                )])
            }
            Request::Search(query) => {
                let prefs = runtime
                    .preferences
                    .read()
                    .map_err(|_| "settings unavailable")?;
                let id = self.provider.as_ref().ok_or("no provider")?;
                if service.effective_provider(&prefs.web_search_provider).await != *id
                    || (*id == registry::default_provider()
                        && prefs.direct_engines() != self.engines)
                {
                    return Err("search settings changed, re-enable web search");
                }
                let provider = service
                    .configured_provider(id)
                    .await
                    .map_err(|_| "provider unavailable")?;
                let request = SearchRequest {
                    query,
                    direct_engines: self.engines.clone(),
                    deadline: Some(deadline),
                    ..Default::default()
                };
                let (response, _) = service
                    .search_with_cache(provider.as_ref(), &request, false)
                    .await
                    .map_err(|e| e.kind())?;
                if response.hits.is_empty()
                    && !response.attempts.is_empty()
                    && !response.attempts.iter().any(|a| a.outcome.responded())
                {
                    return Err("search unavailable");
                }
                let mut documents = Vec::new();
                for hit in response.hits.into_iter().take(5) {
                    if validate_url(&hit.url).is_err() || hit.snippet.trim().is_empty() {
                        continue;
                    }
                    let mut url = hit.url;
                    url.set_query(None);
                    url.set_fragment(None);
                    if self.accepts_site(&url) && public_url(url.as_str()).is_ok() {
                        documents.push((url.to_string(), hit.snippet.chars().take(600).collect()));
                    }
                }
                Ok(documents)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn search_filters_accept_only_exact_public_hosts_and_bounded_limits() {
        let mut settings = Online {
            sites: vec!["Docs.example.org".into()],
            limit: Some(1),
            ..Default::default()
        };
        settings.validate().unwrap();
        assert!(settings.accepts_site(&Url::parse("https://docs.example.org/article").unwrap()));
        assert!(!settings.accepts_site(&Url::parse("https://docs.example.org.other.org/").unwrap()));
        assert!(!settings.accepts_site(&Url::parse("https://other.docs.example.org/").unwrap()));
        for site in [
            "localhost",
            "*.example.org",
            "example.org/path",
            "user@example.org",
            "127.0.0.1",
        ] {
            settings.sites = vec![site.into()];
            assert!(settings.validate().is_err());
        }
        settings.sites.clear();
        for limit in [0, 6] {
            settings.limit = Some(limit);
            assert!(settings.validate().is_err());
        }
    }
}
