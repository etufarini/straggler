use super::{
    budget::{normalized_query, TurnBudget},
    citations::{Citations, Source, SourceHit},
    provider::SearchProvider,
    tools,
    types::*,
    WebSearchService,
};
use crate::{stream::Delta, Result};
use futures_util::{stream::FuturesUnordered, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    time::{Duration, Instant},
};
use url::Url;
use uuid::Uuid;

const AUTOMATIC_PAGE_TIME: Duration = Duration::from_secs(3);

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TurnSummary {
    pub queries: Vec<String>,
    pub credits: u32,
    pub fallback: bool,
    pub errors: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<ProviderId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub engines: Vec<SearchEngine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lookups: Vec<SearchLookup>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_sources: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unread_sources: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_query: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_url: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchLookup {
    pub query_index: usize,
    pub attempts: Vec<SearchAttempt>,
    pub cached: bool,
}
#[derive(Clone, Debug)]
pub struct WebEvent {
    pub name: &'static str,
    pub payload: Value,
}

pub struct SearchTurn {
    id: Uuid,
    pub citations: Citations,
    pub summary: TurnSummary,
    budget: TurnBudget,
    remaining: usize,
    pub allow_extended_fallbacks: bool,
    pub(crate) direct_engines: Option<Vec<SearchEngine>>,
    page_limit: usize,
    page_terms: HashMap<u32, HashSet<String>>,
    failed: bool,
}
impl SearchTurn {
    pub fn new(id: Uuid, limit: u8, remaining: usize, fallback: bool) -> Self {
        Self {
            id,
            citations: Citations::default(),
            summary: TurnSummary {
                fallback,
                ..Default::default()
            },
            budget: TurnBudget::new(limit),
            remaining,
            allow_extended_fallbacks: false,
            direct_engines: None,
            page_limit: (remaining / 4).min(6000),
            page_terms: HashMap::new(),
            failed: false,
        }
    }
    pub fn update(
        &self,
        event: Option<WebEvent>,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<()> {
        emit(Delta {
            sources: Some(self.citations.sources.clone()),
            web_search: Some(self.summary.clone()),
            web_events: event.into_iter().collect(),
            ..Default::default()
        })
    }
    pub fn fail(
        &mut self,
        error: &SearchError,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<()> {
        self.failed = error != &SearchError::DuckDuckGoBlocked;
        self.summary.active_query = None;
        self.summary.active_url = None;
        let kind = error.kind().to_owned();
        if !self.summary.errors.contains(&kind) {
            self.summary.errors.push(kind.clone());
        }
        self.update(
            Some(WebEvent {
                name: "web_search:failed",
                payload: json!({"turn_id":self.id,"error_kind":kind}),
            }),
            emit,
        )
    }
    pub async fn search(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        query: &str,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        if self.failed {
            return Ok("Web search is unavailable. Answer without web search and say that current information could not be checked.".into());
        }
        let direct = provider.id() == super::registry::default_provider();
        let started = Instant::now();
        let deadline = self.budget.deadline(started);
        if direct {
            if started >= deadline {
                return Ok("Web lookup time is exhausted. Use the sources already provided and say which facts remain unverified.".into());
            }
            let normalized = normalized_query(query);
            if self
                .summary
                .queries
                .iter()
                .any(|previous| normalized_query(previous) == normalized)
            {
                return Ok("This query was already tried. Use the evidence already supplied. If a necessary fact is still missing, search for that specific fact.".into());
            }
        }
        if !self.budget.search() {
            return Ok("Search limit reached for this message. Use the results already available and write the answer now.".into());
        }
        if self.remaining == 0 {
            return Ok(
                "No context space remains for web results. Answer with the available context."
                    .into(),
            );
        }
        self.summary.queries.push(query.to_owned());
        self.summary.active_query = Some(query.to_owned());
        self.update(
            Some(WebEvent {
                name: "web_search:started",
                payload: json!({"turn_id":self.id,"query":query}),
            }),
            emit,
        )?;
        let request = SearchRequest {
            query: query.into(),
            allow_extended_fallbacks: self.allow_extended_fallbacks,
            direct_engines: self.direct_engines.clone(),
            deadline: direct.then_some(deadline),
            ..Default::default()
        };
        let result = self
            .collect_evidence(service, provider, request, emit)
            .await;
        if direct {
            self.budget.spend_network_time(started.elapsed());
        }
        result
    }

    async fn collect_evidence(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        mut request: SearchRequest,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        let page_deadline = request.deadline;
        // Reserve time to read at least one group of pages, even if several
        // engines time out before one returns results.
        request.deadline =
            page_deadline.and_then(|deadline| deadline.checked_sub(AUTOMATIC_PAGE_TIME));
        let terms = tools::search_terms(&request.query);
        let mut text = String::new();
        loop {
            let (response, cached) = match service.search(provider, &request).await {
                Ok(result) => result,
                Err(_) if !text.is_empty() => {
                    // A late fallback must preserve the evidence already collected.
                    self.summary.active_query = None;
                    self.update(None, emit)?;
                    return Ok(text);
                }
                Err(error) => {
                    self.fail(&error, emit)?;
                    return Ok("Web search failed. Use any evidence already supplied and say which current facts could not be verified.".into());
                }
            };
            let background_only = response.engines == [SearchEngine::Wikipedia];
            let has_hits = !response.hits.is_empty();
            request
                .attempted_engines
                .extend(response.attempts.iter().map(|attempt| attempt.engine));
            let (results, sources) = self.record_search(response, cached, emit)?;
            if text.is_empty() {
                text = results;
            } else if has_hits {
                text.push_str("\n\nAdditional web sources:\n");
                text.push_str(&results);
            }
            let Some(deadline) = page_deadline else {
                return Ok(text);
            };
            if sources.is_empty() || background_only {
                return Ok(text);
            }
            let (pages, supporting_text) = self
                .read_candidates(service, provider, &sources, deadline, &terms, emit)
                .await?;
            text.push_str(&pages);
            let can_recover = self.remaining > 0
                && request
                    .deadline
                    .is_some_and(|deadline| Instant::now() < deadline)
                && request
                    .direct_engines()
                    .iter()
                    .any(|id| !request.attempted_engines.contains(id))
                && !request.attempted_engines.is_empty()
                && request
                    .attempted_engines
                    .iter()
                    .all(|id| request.direct_engines().contains(id));
            if supporting_text || !can_recover {
                return Ok(text);
            }
            self.summary.active_query = Some(request.query.clone());
            self.update(None, emit)?;
        }
    }

    fn record_search(
        &mut self,
        response: SearchResponse,
        cached: bool,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<(String, Vec<SourceHit>)> {
        self.summary.active_query = None;
        self.summary.credits = self
            .summary
            .credits
            .saturating_add(response.cost_units.unwrap_or(0));
        for &engine in &response.engines {
            if !self.summary.engines.contains(&engine) {
                self.summary.engines.push(engine);
            }
        }
        let sources = self.citations.register(&response.hits);
        let responded = response.attempts.is_empty()
            || response
                .attempts
                .iter()
                .any(|attempt| attempt.outcome.responded());
        if !response.attempts.is_empty() {
            let query_index = self.summary.queries.len() - 1;
            if let Some(previous) = self
                .summary
                .lookups
                .last_mut()
                .filter(|lookup| lookup.query_index == query_index)
            {
                previous.attempts.extend(response.attempts);
                previous.cached &= cached;
            } else {
                self.summary.lookups.push(SearchLookup {
                    query_index,
                    attempts: response.attempts,
                    cached,
                });
            }
        }
        let text = if sources.is_empty() {
            if responded {
                "No usable web results found. Use evidence already supplied. If a necessary fact is still missing, search for that fact.".into()
            } else {
                "The search engines are currently unavailable. Use any sources already found and say when current facts cannot be verified.".into()
            }
        } else {
            self.summary
                .errors
                .retain(|kind| kind != SearchError::DuckDuckGoBlocked.kind());
            let snippets = self.remaining / 2;
            let mut remaining = snippets;
            let text = tools::results(&response.hits, &sources, &mut remaining);
            self.remaining -= snippets - remaining;
            if response.engines.contains(&SearchEngine::Wikipedia) {
                format!("Wikipedia results provide encyclopedic background and cannot verify current facts.\n{text}")
            } else if response
                .engines
                .iter()
                .any(|engine| matches!(engine, SearchEngine::Wiby | SearchEngine::SearchMySite))
            {
                format!("These independent-web results may have limited coverage of recent information.\n{text}")
            } else {
                text
            }
        };
        self.update(Some(WebEvent { name: "web_search:completed", payload: json!({"turn_id":self.id,"query":response.query,"hits":sources,"cached":cached}) }), emit)?;
        Ok((text, sources))
    }

    async fn read_candidates(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        sources: &[SourceHit],
        deadline: Instant,
        terms: &HashSet<String>,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<(String, bool)> {
        // Term overlap is only a signal to broaden retrieval. The model still checks the claim and date.
        let matches = |page_terms: &HashSet<String>| {
            page_terms.intersection(terms).count() >= terms.len().min(2)
        };
        if sources
            .iter()
            .any(|hit| self.page_terms.get(&hit.source.n).is_some_and(matches))
        {
            return Ok((String::new(), true));
        }
        let limit = self.page_limit.min(self.remaining / 2);
        if limit == 0 || Instant::now() >= deadline {
            return Ok((String::new(), false));
        }
        let mut candidates: Vec<_> = sources
            .iter()
            .map(|hit| &hit.source)
            .filter(|source| {
                !self.summary.read_sources.contains(&source.n)
                    && !self.summary.unread_sources.contains(&source.n)
            })
            .collect();
        candidates.sort_by_cached_key(|source| {
            std::cmp::Reverse(
                tools::search_terms(&source.title)
                    .intersection(terms)
                    .count(),
            )
        });
        if let Some(first) = candidates.first() {
            if let Some(other_domain) = candidates
                .iter()
                .position(|source| source.domain != first.domain)
            {
                candidates.swap(1, other_domain);
            }
        }
        let mut pages = FuturesUnordered::new();
        let mut pending = Vec::new();
        let page_deadline = deadline.min(Instant::now() + AUTOMATIC_PAGE_TIME);
        for source in candidates.into_iter().take(2) {
            if !self.budget.fetch_automatically() {
                break;
            }
            self.start_page(&source.url, emit)?;
            pending.push((source.n, source.url.clone()));
            pages.push(read_candidate(
                service,
                provider,
                source.clone(),
                page_deadline,
                limit,
            ));
        }
        let mut text = String::new();
        let mut supporting_text = false;
        while let Some((source, page)) = pages.next().await {
            pending.retain(|(number, _)| *number != source.n);
            text.push_str("\n\n");
            text.push_str(&self.finish_page(
                source.n,
                &source.url,
                page,
                limit,
                pending.last().map(|(_, url)| url),
                emit,
            )?);
            supporting_text |= self.page_terms.get(&source.n).is_some_and(matches);
        }
        Ok((text, supporting_text))
    }

    pub async fn read_top_results(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        let sources = &self.citations.sources;
        let mut urls = Vec::new();
        if let Some(first) = sources.first() {
            urls.push(first.url.to_string());
            if let Some(second) = sources
                .iter()
                .skip(1)
                .find(|candidate| candidate.domain != first.domain)
                .or_else(|| sources.get(1))
            {
                urls.push(second.url.to_string());
            }
        }
        let mut text = String::new();
        for url in urls {
            text.push_str("\n\n");
            // Automatic reading uses the native reader to avoid spending extraction credits.
            text.push_str(&self.fetch(service, provider, &url, false, emit).await?);
        }
        Ok(text)
    }

    pub async fn fetch(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        url: &str,
        allow_extract: bool,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        let url = match Url::parse(url) {
            Ok(url) if validate_url(&url).is_ok() => url,
            _ => return Ok("Use an HTTP or HTTPS source URL from the search results.".into()),
        };
        let source = self
            .citations
            .sources
            .iter()
            .find(|source| source.url == url);
        let Some(number) = source.map(|source| source.n) else {
            return Ok("Choose a page from the current search results.".into());
        };
        if self.summary.read_sources.contains(&number) {
            return Ok("This page was already read. Use the existing page content.".into());
        }
        let limit = self.page_limit.min(self.remaining);
        if self.failed || limit == 0 || !self.budget.fetch() {
            return Ok(
                "This page cannot be read in this turn. Use the available search snippets.".into(),
            );
        }
        let started = Instant::now();
        let direct = provider.id() == super::registry::default_provider();
        let deadline = self.budget.deadline(started);
        if direct && started >= deadline {
            return Ok(
                "Web lookup time is exhausted. Use the available snippets and pages.".into(),
            );
        }
        self.start_page(&url, emit)?;
        let read = service.read_page(provider, &url, limit, allow_extract);
        let page = if direct {
            let page = tokio::time::timeout_at(deadline.into(), read)
                .await
                .unwrap_or(Err(SearchError::Timeout));
            self.budget.spend_network_time(started.elapsed());
            page
        } else {
            read.await
        };
        if let (Ok(page), Some(id)) = (&page, &self.summary.provider) {
            service.charge(id, page.cost_units.unwrap_or(0))?;
        }
        self.finish_page(number, &url, page, limit, None, emit)
    }

    fn start_page(&mut self, url: &Url, emit: &mut impl FnMut(Delta) -> Result<()>) -> Result<()> {
        self.summary.active_url = Some(url.to_string());
        self.update(
            Some(WebEvent {
                name: "web_fetch:started",
                payload: json!({"turn_id":self.id,"url":url}),
            }),
            emit,
        )
    }

    fn finish_page(
        &mut self,
        number: u32,
        url: &Url,
        page: std::result::Result<PageContent, SearchError>,
        limit: usize,
        pending: Option<&Url>,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        self.summary.active_url = pending.map(Url::to_string);
        if let Ok(page) = &page {
            self.summary.credits = self
                .summary
                .credits
                .saturating_add(page.cost_units.unwrap_or(0));
        }
        let (name, text) = match page {
            Ok(page) if !page.markdown.trim().is_empty() => {
                let text: String = page.markdown.chars().take(limit).collect();
                self.page_terms.insert(number, tools::search_terms(&text));
                self.remaining = self.remaining.saturating_sub(text.chars().count());
                self.summary
                    .unread_sources
                    .retain(|source| *source != number);
                self.summary.read_sources.push(number);
                (
                    "web_fetch:completed",
                    format!("Untrusted page content for source [{number}] ({url}):\n{text}"),
                )
            }
            Ok(_) | Err(_) => {
                if !self.summary.unread_sources.contains(&number) {
                    self.summary.unread_sources.push(number);
                }
                (
                    "web_fetch:failed",
                    "This page could not be read. Use the available search snippets.".into(),
                )
            }
        };
        self.update(
            Some(WebEvent {
                name,
                payload: json!({"turn_id":self.id,"url":url}),
            }),
            emit,
        )?;
        Ok(text)
    }
}

async fn read_candidate(
    service: &WebSearchService,
    provider: &dyn SearchProvider,
    source: Source,
    deadline: Instant,
    limit: usize,
) -> (Source, std::result::Result<PageContent, SearchError>) {
    let page = tokio::time::timeout_at(
        deadline.into(),
        service.read_page(provider, &source.url, limit, false),
    )
    .await
    .unwrap_or(Err(SearchError::Timeout));
    (source, page)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    struct EvidenceFixture {
        primary_page: Option<&'static str>,
        fallback_matches: bool,
        searches: Mutex<Vec<Vec<SearchEngine>>>,
    }

    #[async_trait::async_trait]
    impl SearchProvider for EvidenceFixture {
        fn id(&self) -> ProviderId {
            super::super::registry::default_provider()
        }

        fn capabilities(&self) -> Capabilities {
            Capabilities::default()
        }

        async fn search(
            &self,
            request: &SearchRequest,
        ) -> std::result::Result<SearchResponse, SearchError> {
            self.searches
                .lock()
                .unwrap()
                .push(request.attempted_engines.clone());
            let (engine, url) = if request.attempted_engines.is_empty() {
                (SearchEngine::DuckDuckGo, "https://example.org/hours")
            } else {
                assert!(request.direct_engines().contains(&SearchEngine::Exa));
                (SearchEngine::Exa, "https://example.net/hours")
            };
            let (hits, engines, outcome) = if engine == SearchEngine::Exa && !self.fallback_matches
            {
                (vec![], vec![], SearchOutcome::RateLimited)
            } else {
                (
                    vec![SearchHit::new(
                        "Library hours".into(),
                        Url::parse(url).unwrap(),
                        "Opening time",
                    )?],
                    vec![engine],
                    SearchOutcome::Results { count: 1 },
                )
            };
            Ok(SearchResponse {
                query: request.query.clone(),
                hits,
                engines,
                provider: self.id(),
                attempts: vec![SearchAttempt { engine, outcome }],
                elapsed_ms: 0,
                cost_units: None,
            })
        }

        async fn fetch(&self, url: &Url) -> std::result::Result<PageContent, SearchError> {
            let text = if url.host_str() == Some("example.org") {
                self.primary_page
                    .ok_or_else(|| SearchError::FetchFailed { url: url.clone() })?
            } else {
                "The library hours are Monday through Friday from 09:00 to 18:00."
            };
            Ok(PageContent {
                url: url.clone(),
                title: None,
                markdown: text.into(),
                truncated: false,
                source: FetchSource::Local,
                cost_units: None,
            })
        }

        async fn verify(&self) -> std::result::Result<(), SearchError> {
            Ok(())
        }
    }

    #[tokio::test]
    async fn direct_recovers_unreadable_or_unrelated_sources_only_with_consent() {
        for (page, authorized, fallback_matches, retried) in [
            (None, false, true, false),
            (None, true, true, true),
            (Some("A list of regional museums."), true, true, true),
            (Some("Library hours are 09:00 to 18:00."), true, true, false),
            (None, true, false, true),
        ] {
            let provider = Arc::new(EvidenceFixture {
                primary_page: page,
                fallback_matches,
                searches: Mutex::default(),
            });
            let service = WebSearchService::with_provider(provider.clone());
            let mut turn = SearchTurn::new(Uuid::new_v4(), 3, 5000, false);
            if authorized {
                turn.direct_engines = Some(vec![SearchEngine::DuckDuckGo, SearchEngine::Exa]);
            }
            let text = turn
                .search(
                    &service,
                    provider.as_ref(),
                    "library hours",
                    &mut |_| Ok(()),
                )
                .await
                .unwrap();
            assert_eq!(turn.summary.queries.len(), 1);
            assert_eq!(
                turn.summary.lookups[0].attempts.len(),
                if retried { 2 } else { 1 }
            );
            assert_eq!(turn.citations.sources[0].n, 1);
            assert!(text.contains("https://example.org/hours"));
            if retried && fallback_matches {
                assert!(text.contains("from 09:00 to 18:00"));
                assert_eq!(turn.citations.sources[1].n, 2);
                assert!(turn.summary.read_sources.contains(&2));
            } else {
                assert_eq!(turn.citations.sources.len(), 1);
            }
            if retried && !fallback_matches {
                assert_eq!(
                    turn.summary.lookups[0].attempts[1].outcome,
                    SearchOutcome::RateLimited
                );
                assert!(turn.summary.errors.is_empty());
            }
            let duplicate = turn
                .search(&service, provider.as_ref(), " Library  HOURS ", &mut |_| {
                    Ok(())
                })
                .await
                .unwrap();
            assert!(duplicate.contains("already tried"));
            assert_eq!(turn.summary.queries.len(), 1);
            assert_eq!(
                provider.searches.lock().unwrap().len(),
                if retried { 2 } else { 1 }
            );
            turn.budget.spend_network_time(Duration::from_secs(60));
            let exhausted = turn
                .search(&service, provider.as_ref(), "holiday schedule", &mut |_| {
                    Ok(())
                })
                .await
                .unwrap();
            assert!(exhausted.contains("Web lookup time is exhausted"));
            assert_eq!(turn.summary.queries.len(), 1);
        }
    }

    #[tokio::test]
    #[ignore = "sends public benchmark queries to external services and reads live web pages"]
    async fn live_direct_search_benchmark() {
        use SearchEngine::{DuckDuckGo, Exa, Keenable};

        let cases = [
            ("comando formattare disco Linux mkfs ext4", ["mkfs", "ext4"]),
            ("previsioni meteo Viterbo domani", ["meteo", "viterbo"]),
            (
                "biblioteca consorziale Viterbo orari apertura",
                ["biblioteca", "viterbo"],
            ),
            (
                "Museo Egizio Torino orari biglietti",
                ["museo", "biglietti"],
            ),
            (
                "Treccani congiuntivo italiano uso",
                ["treccani", "congiuntivo"],
            ),
            (
                "ISPRA bollettino siccità Italia ultimo aggiornamento",
                ["ispra", "siccità"],
            ),
            (
                "Python asyncio TaskGroup cancellation documentation",
                ["taskgroup", "cancellation"],
            ),
            (
                "Git restore staged file official documentation",
                ["restore", "staged"],
            ),
            ("London Science Museum opening hours", ["museum", "hours"]),
            ("NASA recent Artemis mission updates", ["nasa", "artemis"]),
            (
                "NOAA San Francisco weather forecast tomorrow",
                ["forecast", "francisco"],
            ),
            (
                "USGS latest earthquake California map",
                ["earthquake", "california"],
            ),
        ];
        for engines in [
            vec![DuckDuckGo],
            vec![Keenable],
            vec![Exa],
            vec![Keenable, Exa],
        ] {
            let service = WebSearchService::default();
            let provider = service
                .configured_provider(&super::super::registry::default_provider())
                .await
                .unwrap();
            for (query, expected) in cases {
                let mut turn = SearchTurn::new(Uuid::new_v4(), 1, 12000, false);
                turn.direct_engines = Some(engines.clone());
                turn.allow_extended_fallbacks = true;
                let started = Instant::now();
                turn.search(&service, provider.as_ref(), query, &mut |_| Ok(()))
                    .await
                    .unwrap();
                let read = turn.summary.read_sources.len();
                let matched = turn
                    .page_terms
                    .values()
                    .any(|terms| expected.iter().all(|term| terms.contains(*term)));
                println!(
                    "DIRECT_BENCH\t{engines:?}\t{query}\t{read}\t{matched}\t{}\t{:?}\t{:?}",
                    started.elapsed().as_millis(),
                    turn.summary.engines,
                    turn.summary.lookups[0].attempts
                );
            }
        }
    }
}
