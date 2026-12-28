use super::{
    rate_limit::{self, Cooldown},
    types::*,
};
use dom_smoothie::{Config, Readability, TextMode};
use reqwest::{header::HeaderMap, Client, StatusCode};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::Mutex as AsyncMutex;
use url::{Origin, Url};

const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
const MAX_TRACKED_ORIGINS: usize = 128;

#[derive(Default)]
struct OriginState {
    cooldown: Option<Cooldown>,
}

impl OriginState {
    fn check(&self) -> Result<(), SearchError> {
        self.cooldown
            .as_ref()
            .and_then(Cooldown::active_error)
            .map_or(Ok(()), Err)
    }

    fn observe(&mut self, status: StatusCode, headers: &HeaderMap) -> Result<(), SearchError> {
        let retry_after_s = rate_limit::retry_after(headers);
        let error = match status {
            StatusCode::FORBIDDEN => SearchError::EngineBlocked,
            StatusCode::TOO_MANY_REQUESTS => SearchError::RateLimited { retry_after_s },
            StatusCode::SERVICE_UNAVAILABLE if retry_after_s.is_some() => {
                SearchError::RateLimited { retry_after_s }
            }
            _ => return Ok(()),
        };
        let delay = retry_after_s
            .map(|seconds| Duration::from_secs(u64::from(seconds)))
            .unwrap_or(rate_limit::DEFAULT_COOLDOWN);
        self.cooldown = Cooldown::new(delay, error.clone());
        Err(error)
    }
}

#[derive(Default)]
pub(super) struct PageReader {
    origins: Mutex<HashMap<Origin, Arc<AsyncMutex<OriginState>>>>,
}

impl PageReader {
    fn origin(&self, url: &Url) -> Result<Arc<AsyncMutex<OriginState>>, SearchError> {
        let mut origins = self
            .origins
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?;
        let origin = url.origin();
        if let Some(state) = origins.get(&origin) {
            return Ok(state.clone());
        }
        // Keep only active readers and origins that are still paused.
        origins.retain(|_, state| {
            Arc::strong_count(state) > 1
                || state.try_lock().is_ok_and(|state| state.check().is_err())
        });
        if origins.len() >= MAX_TRACKED_ORIGINS {
            return Err(SearchError::RateLimited {
                retry_after_s: None,
            });
        }
        Ok(origins.entry(origin).or_default().clone())
    }

    pub(super) async fn fetch(&self, url: &Url, budget: usize) -> Result<PageContent, SearchError> {
        self.read(url, budget, false).await
    }

    pub(super) async fn reference(&self, url: &Url) -> Result<PageContent, SearchError> {
        self.read(url, 8192, true).await
    }

    async fn read(
        &self,
        url: &Url,
        budget: usize,
        reference: bool,
    ) -> Result<PageContent, SearchError> {
        tokio::time::timeout(
            Duration::from_secs(15),
            fetch_page(self, url, budget, reference),
        )
        .await
        .map_err(|_| SearchError::Timeout)?
    }
}

// An explicit reference authorizes one public site. Do not follow a
// redirect to a different recipient or a URL carrying query parameters.
fn validate_reference_target(original: &Url, target: &Url) -> Result<(), SearchError> {
    if original.origin() != target.origin()
        || target.query().is_some()
        || target.fragment().is_some()
    {
        return Err(SearchError::InvalidRequest(
            "Reference redirected outside the approved site.".into(),
        ));
    }
    Ok(())
}

async fn fetch_page(
    reader: &PageReader,
    url: &Url,
    budget: usize,
    reference: bool,
) -> Result<PageContent, SearchError> {
    let mut target = url.clone();
    let mut final_response = None;
    for _ in 0..=3 {
        validate_url(&target)?;
        if reference {
            validate_reference_target(url, &target)?;
        }
        // Redirects enter the target origin's own queue and cooldown.
        let mut permit = reader.origin(&target)?.lock_owned().await;
        permit.check()?;
        let lookup = target.clone();
        let addresses = tokio::task::spawn_blocking(move || lookup.socket_addrs(|| None))
            .await
            .map_err(|_| SearchError::ProviderUnavailable)?
            .map_err(|_| SearchError::FetchFailed { url: url.clone() })?;
        if addresses.is_empty()
            || addresses
                .iter()
                .any(|address| !public_address(address.ip()))
        {
            return Err(SearchError::InvalidRequest(
                "Web pages must use a public Internet address.".into(),
            ));
        }
        // Pin the validated addresses and validate each redirect independently.
        let client = Client::builder()
            .no_proxy()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .resolve_to_addrs(target.host_str().unwrap_or_default(), &addresses)
            .user_agent("Straggler desktop")
            .build()
            .map_err(|_| SearchError::ProviderUnavailable)?;
        let response = client
            .get(target.clone())
            .send()
            .await
            .map_err(|_| SearchError::FetchFailed { url: url.clone() })?;
        permit.observe(response.status(), response.headers())?;
        if response.status().is_redirection() {
            let location = response
                .headers()
                .get("location")
                .and_then(|value| value.to_str().ok())
                .ok_or_else(|| SearchError::FetchFailed { url: url.clone() })?;
            target = target
                .join(location)
                .map_err(|_| SearchError::FetchFailed { url: url.clone() })?;
        } else {
            final_response = Some((response, permit));
            break;
        }
    }
    let (mut response, permit) =
        final_response.ok_or_else(|| SearchError::FetchFailed { url: url.clone() })?;
    if !response.status().is_success()
        || validate_url(response.url()).is_err()
        || response
            .content_length()
            .is_some_and(|n| n > MAX_PAGE_BYTES as u64)
    {
        return Err(SearchError::FetchFailed { url: url.clone() });
    }
    let final_url = response.url().clone();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    if !content_type.contains("text/html") && !content_type.contains("application/xhtml+xml") {
        return Err(SearchError::FetchFailed { url: url.clone() });
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| SearchError::FetchFailed { url: url.clone() })?
    {
        if bytes.len() + chunk.len() > MAX_PAGE_BYTES {
            return Err(SearchError::FetchFailed { url: url.clone() });
        }
        bytes.extend_from_slice(&chunk);
    }
    drop(permit);
    let html = String::from_utf8_lossy(&bytes).into_owned();
    tokio::task::spawn_blocking(move || extract(final_url, &html, budget))
        .await
        .map_err(|_| SearchError::ProviderUnavailable)?
}
pub(super) fn public_address(address: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match address {
        IpAddr::V4(ip) => {
            let octets = ip.octets();
            !ip.is_private()
                && !ip.is_loopback()
                && !ip.is_link_local()
                && !ip.is_broadcast()
                && !ip.is_documentation()
                && !ip.is_multicast()
                && octets[0] != 0
                && octets[0] < 240
                && !(octets[0] == 100 && (64..=127).contains(&octets[1]))
                && !(octets[0] == 198 && (18..=19).contains(&octets[1]))
        }
        IpAddr::V6(ip) => {
            if let Some(ipv4) = ip.to_ipv4() {
                return public_address(IpAddr::V4(ipv4));
            }
            !ip.is_loopback()
                && !ip.is_unspecified()
                && !ip.is_multicast()
                && !ip.is_unique_local()
                && !ip.is_unicast_link_local()
                && ip.segments()[..2] != [0x2001, 0xdb8]
        }
    }
}

fn extract(url: Url, html: &str, budget: usize) -> Result<PageContent, SearchError> {
    let config = Config {
        text_mode: TextMode::Markdown,
        max_elements_to_parse: 30000,
        ..Default::default()
    };
    let mut reader = Readability::new(html, Some(url.as_str()), Some(config))
        .map_err(|_| SearchError::FetchFailed { url: url.clone() })?;
    let article = reader
        .parse()
        .map_err(|_| SearchError::FetchFailed { url: url.clone() })?;
    let text = article.text_content.to_string();
    if text.trim().is_empty() {
        return Err(SearchError::FetchFailed { url });
    }
    Ok(PageContent {
        url,
        title: Some(article.title),
        truncated: text.chars().count() > budget,
        markdown: text.chars().take(budget).collect(),
        source: FetchSource::Local,
        cost_units: Some(0),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    use crate::web_search::{providers::mock::MockProvider, WebSearchService};
    use reqwest::header::RETRY_AFTER;
    #[test]
    fn reference_redirects_stay_on_the_approved_site() {
        let original = Url::parse("https://example.org/guide").unwrap();
        assert!(validate_reference_target(&original, &original.join("/guide/").unwrap()).is_ok());
        for target in [
            "http://example.org",
            "https://other.example.org",
            "https://example.org:8080",
            "/login?redirect=guide",
        ] {
            assert!(validate_reference_target(&original, &original.join(target).unwrap()).is_err());
        }
    }

    #[test]
    fn pages_cannot_reach_local_networks_or_metadata_services() {
        for address in [
            "127.0.0.1",
            "10.1.2.3",
            "172.16.1.1",
            "192.168.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "fc00::1",
            "fe80::1",
        ] {
            assert!(!public_address(address.parse().unwrap()), "{address}");
        }
        assert!(public_address("8.8.8.8".parse().unwrap()));
        assert!(public_address("2606:4700:4700::1111".parse().unwrap()));
    }
    #[test]
    fn readability_strips_navigation_and_respects_markdown_budget() {
        let html = format!("<html><head><title>Article</title></head><body><nav>Navigation</nav><article><h1>Article</h1><p>{}</p><p><strong>Important</strong> source.</p></article></body></html>", "Readable sentences about the subject. ".repeat(100));
        let page = extract(
            Url::parse("https://example.org/article").unwrap(),
            &html,
            600,
        )
        .unwrap();
        assert!(page.truncated);
        assert_eq!(page.markdown.chars().count(), 600);
        assert!(!page.markdown.contains("Navigation"));
    }
    #[tokio::test]
    async fn rejects_non_http_and_unreadable_pages() {
        assert!(PageReader::default()
            .fetch(&Url::parse("file:///etc/passwd").unwrap(), 1000)
            .await
            .is_err());
        assert!(extract(
            Url::parse("https://example.org").unwrap(),
            "<html><body></body></html>",
            1000
        )
        .is_err());
    }

    #[tokio::test]
    async fn blocked_origins_pause_other_urls_and_prevent_extract_fallback() {
        // The mock would return FetchFailed for these URLs if the reader sent them to Extract.
        let provider = MockProvider::default();
        for (status, error) in [
            (
                StatusCode::TOO_MANY_REQUESTS,
                SearchError::RateLimited {
                    retry_after_s: Some(90),
                },
            ),
            (StatusCode::FORBIDDEN, SearchError::EngineBlocked),
        ] {
            let service = WebSearchService::default();
            let blocked = Url::parse("http://127.0.0.1:1/blocked").unwrap();
            let sibling = blocked.join("/other-page").unwrap();
            let other_origin = Url::parse("http://127.0.0.1:2/other-page").unwrap();
            let mut headers = HeaderMap::new();
            headers.insert(RETRY_AFTER, "90".parse().unwrap());
            assert_eq!(
                service
                    .pages
                    .origin(&blocked)
                    .unwrap()
                    .lock()
                    .await
                    .observe(status, &headers),
                Err(error.clone())
            );
            for url in [&blocked, &sibling] {
                let error_from_read = service
                    .read_page(&provider, url, 1000, true)
                    .await
                    .unwrap_err();
                assert_eq!(error_from_read.kind(), error.kind());
            }
            assert!(matches!(
                service
                    .read_page(&provider, &other_origin, 1000, true)
                    .await,
                Err(SearchError::InvalidRequest(_))
            ));
        }
    }
}
