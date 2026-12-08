use crate::{
    web_search::{fetch_local, provider::SearchProvider, tools::search_terms, types::*},
    Result as AppResult,
};
use async_trait::async_trait;
use dom_smoothie::Readability;
use futures_util::StreamExt;
use reqwest::{header, Client, StatusCode};
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::Mutex,
    time::{Duration, Instant, SystemTime},
};
use url::Url;

const TIMEOUT: Duration = Duration::from_secs(5);
const PARALLEL_TIMEOUT: Duration = Duration::from_secs(8);
const DEFAULT_COOLDOWN: Duration = Duration::from_secs(60);
pub(super) const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

pub fn info() -> ProviderInfo {
    ProviderInfo {
        id: ProviderId("direct".into()),
        name: "Direct search".into(),
        signup_url: None,
        key_placeholder: None,
        plan_description: "No API key required. Searches DuckDuckGo, with optional Parallel and independent sources as fallbacks."
            .into(),
        search_cost_description: "no API credits".into(),
    }
}

pub struct Direct {
    client: Client,
    cooldowns: Mutex<HashMap<SearchEngine, Instant>>,
}

impl Direct {
    pub fn new() -> AppResult<Self> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(TIMEOUT)
            .user_agent("Straggler desktop")
            .build()
            .map_err(|_| "Cannot prepare the direct search client.")?;
        Ok(Self {
            client,
            cooldowns: Mutex::default(),
        })
    }

    fn pause_engine(&self, engine: SearchEngine, delay: Duration) {
        let Some(until) = Instant::now().checked_add(delay) else {
            return;
        };
        if let Ok(mut cooldowns) = self.cooldowns.lock() {
            let current = cooldowns.entry(engine).or_insert(until);
            *current = (*current).max(until);
        }
    }

    fn cooling_down(&self, engine: SearchEngine) -> Result<bool, SearchError> {
        Ok(self
            .cooldowns
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .get(&engine)
            .is_some_and(|until| *until > Instant::now()))
    }

    async fn attempt(
        &self,
        engine: SearchEngine,
        request: &SearchRequest,
    ) -> Result<Vec<SearchHit>, SearchOutcome> {
        match self.cooling_down(engine) {
            Ok(true) => return Err(SearchOutcome::CoolingDown),
            Err(_) => return Err(SearchOutcome::Unavailable),
            Ok(false) => {}
        }
        let engine_timeout = if engine == SearchEngine::Parallel {
            PARALLEL_TIMEOUT
        } else {
            TIMEOUT
        };
        let timeout = request.deadline.map_or(engine_timeout, |deadline| {
            engine_timeout.min(deadline.saturating_duration_since(Instant::now()))
        });
        if timeout.is_zero() {
            return Err(SearchOutcome::BudgetExpired);
        }
        let response = tokio::time::timeout(timeout, async {
            if engine == SearchEngine::Parallel {
                super::parallel::search(&self.client, request).await
            } else {
                self.lookup(engine, request).await
            }
        })
        .await
        .unwrap_or(Err(SearchError::Timeout));
        let outcome = match response {
            Ok(hits) => return Ok(hits),
            Err(SearchError::DuckDuckGoBlocked) => {
                self.pause_engine(engine, DEFAULT_COOLDOWN);
                SearchOutcome::Blocked
            }
            Err(SearchError::RateLimited { retry_after_s }) => {
                self.pause_engine(
                    engine,
                    retry_after_s.map_or(DEFAULT_COOLDOWN, |seconds| {
                        Duration::from_secs(u64::from(seconds))
                    }),
                );
                SearchOutcome::RateLimited
            }
            Err(SearchError::Offline) => SearchOutcome::Offline,
            Err(SearchError::Timeout) => SearchOutcome::Timeout,
            Err(_) => SearchOutcome::Unavailable,
        };
        Err(outcome)
    }

    async fn lookup(
        &self,
        engine: SearchEngine,
        request: &SearchRequest,
    ) -> Result<Vec<SearchHit>, SearchError> {
        let endpoint = engine.endpoint(&request.query);
        let mut http_request = self.client.get(endpoint.clone());
        if engine == SearchEngine::Wikipedia {
            http_request = http_request
                .header(
                    header::USER_AGENT,
                    concat!(
                        "Straggler/",
                        env!("CARGO_PKG_VERSION"),
                        " (https://github.com/etufarini/Straggler/issues)"
                    ),
                )
                .header(header::ACCEPT, "application/json")
                .query(&[
                    ("action", "query"),
                    ("list", "search"),
                    ("format", "json"),
                    ("srnamespace", "0"),
                    ("srsearch", request.query.trim()),
                    ("srlimit", &request.max_results.to_string()),
                ]);
        } else {
            http_request = http_request
                .header(header::ACCEPT, "text/html")
                .query(&[("q", request.query.trim())]);
        }
        let response = http_request.send().await.map_err(network_error)?;
        if engine == SearchEngine::DuckDuckGo
            && matches!(
                response.status(),
                StatusCode::ACCEPTED | StatusCode::FORBIDDEN
            )
        {
            return Err(SearchError::DuckDuckGoBlocked);
        }
        check_status(&response)?;
        let expected_type = if engine == SearchEngine::Wikipedia {
            "application/json"
        } else {
            "text/html"
        };
        let matches_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| value.split(';').next() == Some(expected_type));
        if !matches_type
            || response
                .content_length()
                .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
        {
            return Err(SearchError::ProviderUnavailable);
        }
        let mut bytes = Vec::new();
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(network_error)?;
            if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
                return Err(SearchError::ProviderUnavailable);
            }
            bytes.extend_from_slice(&chunk);
        }
        let limit = request.max_results as usize;
        tokio::task::spawn_blocking(move || {
            engine.parse(&String::from_utf8_lossy(&bytes), &endpoint, limit)
        })
        .await
        .map_err(|_| SearchError::ProviderUnavailable)?
    }
}

#[async_trait]
impl SearchProvider for Direct {
    fn id(&self) -> ProviderId {
        info().id
    }

    fn capabilities(&self) -> Capabilities {
        Capabilities::default()
    }

    async fn search(&self, request: &SearchRequest) -> Result<SearchResponse, SearchError> {
        request.validate()?;
        let started = Instant::now();
        let route = search_engines(request, |engine| self.attempt(engine, request)).await;
        Ok(SearchResponse {
            query: request.query.clone(),
            hits: route.hits,
            provider: self.id(),
            engines: route.engines,
            attempts: route.attempts,
            elapsed_ms: started.elapsed().as_millis() as u32,
            cost_units: None,
        })
    }

    async fn verify(&self) -> Result<(), SearchError> {
        Ok(())
    }
}

#[derive(Default)]
struct SearchRoute {
    engines: Vec<SearchEngine>,
    hits: Vec<SearchHit>,
    attempts: Vec<SearchAttempt>,
    seen: HashSet<Url>,
}

impl SearchRoute {
    fn record(
        &mut self,
        engine: SearchEngine,
        response: Result<Vec<SearchHit>, SearchOutcome>,
        limit: usize,
        terms: Option<&HashSet<String>>,
    ) {
        let outcome = match response {
            Err(outcome) => outcome,
            Ok(hits) if hits.is_empty() => SearchOutcome::NoResults,
            Ok(mut hits) => {
                if let Some(terms) = terms {
                    hits.retain(|hit| relevant_fallback(engine, terms, hit));
                }
                if hits.is_empty() {
                    SearchOutcome::NoUsableResults
                } else {
                    let count = hits.len();
                    let before = self.hits.len();
                    self.hits.extend(
                        hits.into_iter()
                            .filter(|hit| self.seen.insert(hit.url.clone()))
                            .take(limit - before),
                    );
                    if self.hits.len() > before {
                        self.engines.push(engine);
                    }
                    SearchOutcome::Results { count }
                }
            }
        };
        self.attempts.push(SearchAttempt { engine, outcome });
    }
}

async fn search_engines<Fut>(
    request: &SearchRequest,
    lookup: impl Fn(SearchEngine) -> Fut,
) -> SearchRoute
where
    Fut: Future<Output = Result<Vec<SearchHit>, SearchOutcome>>,
{
    use SearchEngine::{DuckDuckGo, Parallel, SearchMySite, Wiby, Wikipedia};
    let limit = request.max_results as usize;
    let mut route = SearchRoute::default();
    if request.direct_route != DirectRoute::Standard {
        if request.allow_parallel {
            route.record(Parallel, lookup(Parallel).await, limit, None);
        }
        if request.direct_route == DirectRoute::ParallelOnly || !route.hits.is_empty() {
            return route;
        }
    }
    route.record(DuckDuckGo, lookup(DuckDuckGo).await, limit, None);
    if route.hits.is_empty()
        && request.allow_parallel
        && request.direct_route == DirectRoute::Standard
    {
        route.record(Parallel, lookup(Parallel).await, limit, None);
    }
    if !route.hits.is_empty() {
        return route;
    }
    if !request.allow_extended_fallbacks {
        route.record(Wiby, lookup(Wiby).await, limit, None);
        return route;
    }
    let terms = search_terms(&request.query);
    let (wiby, independent_sites) = tokio::join!(lookup(Wiby), lookup(SearchMySite));
    route.record(Wiby, wiby, limit, Some(&terms));
    route.record(SearchMySite, independent_sites, limit, Some(&terms));
    if route.hits.is_empty() {
        route.record(Wikipedia, lookup(Wikipedia).await, limit, Some(&terms));
    }
    route
}

impl SearchEngine {
    fn endpoint(self, query: &str) -> Url {
        Url::parse(match self {
            Self::DuckDuckGo => "https://html.duckduckgo.com/html/",
            Self::Wiby => "https://wiby.org/",
            Self::SearchMySite => "https://searchmysite.net/search/",
            Self::Wikipedia => wikipedia_endpoint(query),
            Self::Parallel => unreachable!("Parallel uses Streamable HTTP"),
        })
        .expect("search engines have fixed HTTPS endpoints")
    }

    fn parse(
        self,
        html: &str,
        endpoint: &Url,
        limit: usize,
    ) -> Result<Vec<SearchHit>, SearchError> {
        if self == Self::Wikipedia {
            return wikipedia_results(html, endpoint, limit);
        }
        let doc = Readability::from(html).doc;
        if self == Self::DuckDuckGo
            && doc
                .select("#challenge-form, .anomaly-modal__modal")
                .exists()
        {
            return Err(SearchError::DuckDuckGoBlocked);
        }
        let mut hits = Vec::new();
        let mut seen = HashSet::new();
        match self {
            Self::DuckDuckGo => {
                for result in doc.select(".result:not(.result--ad)").iter() {
                    let link = result.select_single("a.result__a");
                    let Some(href) = link.attr("href") else {
                        continue;
                    };
                    add_hit(
                        &mut hits,
                        &mut seen,
                        result_url(self, endpoint, &href),
                        &link.text(),
                        &result.select_single(".result__snippet").text(),
                    );
                    if hits.len() == limit {
                        break;
                    }
                }
            }
            Self::SearchMySite => {
                for result in doc.select(".search-result").iter() {
                    let link = result.select_single("a.result-title");
                    let Some(href) = link.attr("href") else {
                        continue;
                    };
                    add_hit(
                        &mut hits,
                        &mut seen,
                        result_url(self, endpoint, &href),
                        &link.text(),
                        &result.select_single("#result-hightlight").text(),
                    );
                    if hits.len() == limit {
                        break;
                    }
                }
            }
            Self::Wikipedia | Self::Parallel => unreachable!("this engine returns JSON"),
            Self::Wiby => {
                for link in doc.select("a.tlink").iter() {
                    let Some(href) = link.attr("href") else {
                        continue;
                    };
                    let snippet = link.next_sibling().next_sibling().next_sibling();
                    add_hit(
                        &mut hits,
                        &mut seen,
                        result_url(self, endpoint, &href),
                        &link.text(),
                        &snippet.text(),
                    );
                    if hits.len() == limit {
                        break;
                    }
                }
            }
        }
        let empty = match self {
            Self::DuckDuckGo => doc.select(".result--no-result, .no-results").exists(),
            Self::SearchMySite => doc
                .select("main, .container")
                .text()
                .contains("No results found"),
            Self::Wikipedia | Self::Parallel => unreachable!("this engine returns JSON"),
            Self::Wiby => doc
                .select("blockquote p.pin")
                .text()
                .contains("That's everything I could find."),
        };
        if !hits.is_empty() || empty {
            Ok(hits)
        } else {
            // Access challenges and unfamiliar markup must not look like an empty search.
            Err(SearchError::ProviderUnavailable)
        }
    }
}

fn relevant_fallback(engine: SearchEngine, terms: &HashSet<String>, hit: &SearchHit) -> bool {
    if terms.is_empty() {
        return engine != SearchEngine::Wikipedia;
    }
    let mut matched = search_terms(&hit.title);
    if engine != SearchEngine::Wikipedia {
        matched.extend(search_terms(&hit.snippet));
    }
    // Smaller indexes can return loosely related pages. Require up to three
    // keywords, using only the article title for Wikipedia.
    matched.intersection(terms).count() >= terms.len().min(3)
}

fn wikipedia_endpoint(query: &str) -> &'static str {
    match whatlang::detect(query).map(|info| info.lang()) {
        Some(whatlang::Lang::Ita) => "https://it.wikipedia.org/w/api.php",
        Some(whatlang::Lang::Fra) => "https://fr.wikipedia.org/w/api.php",
        Some(whatlang::Lang::Spa) => "https://es.wikipedia.org/w/api.php",
        Some(whatlang::Lang::Deu) => "https://de.wikipedia.org/w/api.php",
        Some(whatlang::Lang::Por) => "https://pt.wikipedia.org/w/api.php",
        _ => "https://en.wikipedia.org/w/api.php",
    }
}

fn wikipedia_results(
    json: &str,
    endpoint: &Url,
    limit: usize,
) -> Result<Vec<SearchHit>, SearchError> {
    let response: serde_json::Value =
        serde_json::from_str(json).map_err(|_| SearchError::ProviderUnavailable)?;
    let results = response["query"]["search"]
        .as_array()
        .ok_or(SearchError::ProviderUnavailable)?;
    let mut hits = Vec::new();
    let mut seen = HashSet::new();
    for result in results {
        let Some(title) = result["title"].as_str() else {
            continue;
        };
        let mut url = endpoint
            .join("/wiki/")
            .expect("fixed Wikipedia article path");
        url.path_segments_mut()
            .expect("Wikipedia uses HTTPS")
            .pop_if_empty()
            .push(&title.replace(' ', "_"));
        let snippet = result["snippet"].as_str().unwrap_or_default();
        let document = Readability::from(snippet).doc;
        add_hit(
            &mut hits,
            &mut seen,
            Some(url),
            title,
            &document.select_single("body").text(),
        );
        if hits.len() == limit {
            break;
        }
    }
    Ok(hits)
}

fn result_url(engine: SearchEngine, endpoint: &Url, href: &str) -> Option<Url> {
    let link = endpoint.join(href).ok()?;
    let url = if engine == SearchEngine::DuckDuckGo
        && matches!(
            link.host_str(),
            Some("duckduckgo.com" | "html.duckduckgo.com")
        ) {
        if link.path() != "/l/" {
            return None;
        }
        let destination = link.query_pairs().find(|(name, _)| name == "uddg")?.1;
        Url::parse(&destination).ok()?
    } else {
        link
    };
    public_result_url(url)
}

pub(super) fn public_result_url(mut url: Url) -> Option<Url> {
    validate_url(&url).ok()?;
    match url.host()? {
        url::Host::Ipv4(address) if !fetch_local::public_address(address.into()) => return None,
        url::Host::Ipv6(address) if !fetch_local::public_address(address.into()) => return None,
        url::Host::Domain(domain)
            if !domain.trim_end_matches('.').contains('.')
                || domain.trim_end_matches('.').ends_with(".localhost")
                || domain.trim_end_matches('.').ends_with(".local") =>
        {
            return None
        }
        _ => {}
    }
    url.set_fragment(None);
    Some(url)
}

pub(super) fn add_hit(
    hits: &mut Vec<SearchHit>,
    seen: &mut HashSet<Url>,
    url: Option<Url>,
    title: &str,
    snippet: &str,
) {
    let title: String = title.trim().chars().take(4096).collect();
    if title.is_empty() {
        return;
    }
    let Some(url) = url.filter(|url| seen.insert(url.clone())) else {
        return;
    };
    if let Ok(hit) = SearchHit::new(title, url, snippet.trim()) {
        hits.push(hit);
    }
}

pub(super) fn network_error(error: reqwest::Error) -> SearchError {
    if error.is_timeout() {
        SearchError::Timeout
    } else {
        SearchError::Offline
    }
}

pub(super) fn check_status(response: &reqwest::Response) -> Result<(), SearchError> {
    if response.status().is_success() {
        return Ok(());
    }
    if response.status() != StatusCode::TOO_MANY_REQUESTS {
        return Err(SearchError::ProviderUnavailable);
    }
    let retry_after_s = response
        .headers()
        .get(header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value.parse().ok().or_else(|| {
                let retry = httpdate::parse_http_date(value).ok()?;
                let delay = retry.duration_since(SystemTime::now()).unwrap_or_default();
                Some(delay.as_secs().saturating_add(1).min(u32::MAX as u64) as u32)
            })
        });
    Err(SearchError::RateLimited { retry_after_s })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_search_skips_engines_in_cooldown() {
        let provider = Direct::new().unwrap();
        provider.pause_engine(SearchEngine::DuckDuckGo, DEFAULT_COOLDOWN);
        assert_eq!(
            provider
                .attempt(SearchEngine::DuckDuckGo, &SearchRequest::default())
                .await
                .unwrap_err(),
            SearchOutcome::CoolingDown
        );
    }

    #[tokio::test]
    async fn an_expired_deadline_does_not_contact_an_engine() {
        let provider = Direct::new().unwrap();
        let request = SearchRequest {
            deadline: Some(Instant::now()),
            ..Default::default()
        };
        assert_eq!(
            provider
                .attempt(SearchEngine::DuckDuckGo, &request)
                .await
                .unwrap_err(),
            SearchOutcome::BudgetExpired
        );
    }

    #[tokio::test]
    async fn a_one_time_parallel_retry_starts_with_parallel_and_requires_consent() {
        use std::future::ready;
        let mut request = SearchRequest {
            allow_parallel: true,
            direct_route: DirectRoute::ParallelFirst,
            ..Default::default()
        };
        let route = search_engines(&request, |engine| {
            assert_eq!(engine, SearchEngine::Parallel);
            ready(Ok(vec![test_hit("https://example.org/")]))
        })
        .await;
        assert_eq!(route.engines, vec![SearchEngine::Parallel]);
        request.allow_parallel = false;
        request.direct_route = DirectRoute::ParallelOnly;
        let route = search_engines(
            &request,
            |_| -> std::future::Ready<Result<Vec<SearchHit>, SearchOutcome>> {
                panic!("The one-time route must still require consent");
            },
        )
        .await;
        assert!(route.attempts.is_empty());
    }

    fn test_hit(url: &str) -> SearchHit {
        SearchHit::new(
            "Rust".into(),
            Url::parse(url).unwrap(),
            "Rust documentation",
        )
        .unwrap()
    }

    #[tokio::test]
    async fn uses_parallel_only_after_an_unusable_primary_and_with_opt_in() {
        use std::{cell::RefCell, future::ready};
        let attempted = RefCell::new(Vec::new());
        for (primary, opt_in, expected) in [
            (Ok(vec![]), false, SearchEngine::Wiby),
            (Err(SearchOutcome::Unavailable), false, SearchEngine::Wiby),
            (Err(SearchOutcome::Blocked), true, SearchEngine::Parallel),
            (
                Ok(vec![test_hit("https://example.org/primary")]),
                true,
                SearchEngine::DuckDuckGo,
            ),
        ] {
            let request = SearchRequest {
                allow_parallel: opt_in,
                ..Default::default()
            };
            let route = search_engines(&request, |engine| {
                attempted.borrow_mut().push(engine);
                ready(if engine == SearchEngine::DuckDuckGo {
                    primary.clone()
                } else {
                    assert_eq!(engine, expected);
                    Ok(vec![test_hit("https://example.org/fallback")])
                })
            })
            .await;
            assert_eq!(route.engines, vec![expected]);
            assert_eq!(route.hits.len(), 1);
            let actual: Vec<_> = route
                .attempts
                .iter()
                .map(|attempt| attempt.engine)
                .collect();
            assert_eq!(actual, attempted.take());
            if expected == SearchEngine::Parallel {
                assert_eq!(route.attempts[0].outcome, SearchOutcome::Blocked);
                assert_eq!(
                    route.attempts[1].outcome,
                    SearchOutcome::Results { count: 1 }
                );
            }
        }
    }

    #[tokio::test]
    async fn a_block_and_empty_fallback_are_both_reported() {
        let route = search_engines(&SearchRequest::default(), |engine| {
            std::future::ready(match engine {
                SearchEngine::DuckDuckGo => Err(SearchOutcome::Blocked),
                SearchEngine::Wiby => Ok(vec![]),
                _ => unreachable!("expanded destinations require acknowledgement"),
            })
        })
        .await;
        assert!(route.hits.is_empty());
        assert_eq!(route.attempts[0].outcome, SearchOutcome::Blocked);
        assert_eq!(route.attempts[1].outcome, SearchOutcome::NoResults);
    }

    #[tokio::test]
    async fn recovers_from_parallel_errors_and_deduplicates_independent_hits() {
        use std::future::ready;
        let request = SearchRequest {
            query: "Rust".into(),
            allow_extended_fallbacks: true,
            allow_parallel: true,
            ..Default::default()
        };
        let route = search_engines(&request, |engine| {
            ready(match engine {
                SearchEngine::DuckDuckGo => Err(SearchOutcome::Blocked),
                SearchEngine::Parallel => Err(SearchOutcome::RateLimited),
                SearchEngine::Wiby => Ok(vec![test_hit("https://example.org/a")]),
                SearchEngine::SearchMySite => Ok(vec![
                    test_hit("https://example.org/a"),
                    test_hit("https://example.org/b"),
                ]),
                SearchEngine::Wikipedia => unreachable!("general search already found sources"),
            })
        })
        .await;
        assert_eq!(route.hits.len(), 2);
        assert_eq!(
            route.engines,
            vec![SearchEngine::Wiby, SearchEngine::SearchMySite]
        );
        assert_eq!(route.attempts[1].outcome, SearchOutcome::RateLimited);

        let mut request = request;
        request.allow_parallel = false;
        let route = search_engines(&request, |engine| {
            ready(match engine {
                SearchEngine::DuckDuckGo => Err(SearchOutcome::Blocked),
                SearchEngine::Parallel => unreachable!("Parallel requires explicit opt-in"),
                SearchEngine::Wiby | SearchEngine::SearchMySite => Ok(vec![]),
                SearchEngine::Wikipedia => Ok(vec![test_hit("https://en.wikipedia.org/wiki/Rust")]),
            })
        })
        .await;
        assert_eq!(route.hits.len(), 1);
        assert_eq!(route.engines, vec![SearchEngine::Wikipedia]);
        assert_eq!(
            route.attempts.last().unwrap().engine,
            SearchEngine::Wikipedia
        );
    }

    #[test]
    fn search_my_site_normalizes_results_and_rejects_nonpublic_links() {
        let engine = SearchEngine::SearchMySite;
        let html = r#"
          <div class="search-result"><a class="result-title" href="https://example.org/a">Async &amp; Rust</a>
          <p id="result-hightlight">Details about <b>tasks</b>.</p></div>
          <div class="search-result"><a class="result-title" href="http://127.0.0.1/test">Private result</a></div>
        "#;
        let hits = engine.parse(html, &engine.endpoint(""), 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "Async & Rust");
        assert_eq!(hits[0].snippet, "Details about tasks.");
        assert!(engine
            .parse("<main>No results found</main>", &engine.endpoint(""), 5)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn fallback_relevance_distinguishes_background_from_unrelated_articles() {
        let rust = SearchHit::new(
            "Rust (linguaggio di programmazione)".into(),
            Url::parse("https://example.org/rust").unwrap(),
            "",
        )
        .unwrap();
        let unrelated = SearchHit::new(
            "2021 in Italy".into(),
            Url::parse("https://example.org/italy").unwrap(),
            "Weather events in Viterbo",
        )
        .unwrap();
        assert!(relevant_fallback(
            SearchEngine::Wikipedia,
            &search_terms("linguaggio di programmazione Rust"),
            &rust
        ));
        let json = SearchHit::new(
            "JSON".into(),
            Url::parse("https://example.org/json").unwrap(),
            "Indipendente dal linguaggio di programmazione",
        )
        .unwrap();
        assert!(!relevant_fallback(
            SearchEngine::Wiby,
            &search_terms("linguaggio di programmazione Rust"),
            &json
        ));
        assert!(!relevant_fallback(
            SearchEngine::Wikipedia,
            &search_terms("meteo Viterbo domani previsioni"),
            &unrelated
        ));
        let blog = SearchHit::new(
            "Structured concurrency".into(),
            Url::parse("https://example.org/concurrency").unwrap(),
            "Python asyncio TaskGroup",
        )
        .unwrap();
        assert!(relevant_fallback(
            SearchEngine::SearchMySite,
            &search_terms("python asyncio TaskGroup cancellation"),
            &blog
        ));
    }

    #[test]
    fn wikipedia_returns_article_links_and_plain_excerpts() {
        let engine = SearchEngine::Wikipedia;
        let endpoint = engine.endpoint("linguaggio di programmazione");
        let body = r#"{"query":{"search":[{"title":"Rust (linguaggio di programmazione)","snippet":"Un <span>linguaggio</span> &amp; un progetto."}]}}"#;
        let hits = engine.parse(body, &endpoint, 5).unwrap();
        assert_eq!(hits[0].url.host_str(), endpoint.host_str());
        assert_eq!(
            hits[0].url.path(),
            "/wiki/Rust_(linguaggio_di_programmazione)"
        );
        assert_eq!(hits[0].snippet, "Un linguaggio & un progetto.");
        assert!(engine
            .parse(r#"{"error":{"code":"ratelimited"}}"#, &endpoint, 5)
            .is_err());
    }

    #[test]
    fn duckduckgo_preserves_snippets_and_unwraps_only_result_links() {
        let engine = SearchEngine::DuckDuckGo;
        let html = r#"
          <div class="result"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa%23fragment">A &amp; B</a>
          <a class="result__snippet">Paese <b>italiano</b></a></div>
          <div class="result"><a class="result__a" href="https://example.org/a">Duplicate</a></div>
          <div class="result"><a class="result__a" href="https://127.0.0.1/">Private</a></div>
          <div class="result"><a class="result__a" href="https://name:secret@example.com/">Credentials</a></div>
          <div class="result"><a class="result__a" href="javascript:alert(0)">Script</a></div>"#;
        let hits = engine.parse(html, &engine.endpoint(""), 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].url.as_str(), "https://example.org/a");
        assert_eq!(hits[0].title, "A & B");
        assert_eq!(hits[0].snippet, "Paese italiano");
    }

    #[test]
    fn recognizes_empty_responses_but_rejects_challenges_and_unknown_html() {
        let engine = SearchEngine::DuckDuckGo;
        assert!(engine
            .parse(
                r#"<div class="no-results">No results</div>"#,
                &engine.endpoint(""),
                5
            )
            .unwrap()
            .is_empty());
        assert_eq!(
            engine
                .parse(
                    r#"<form id="challenge-form">Access challenge</form>"#,
                    &engine.endpoint(""),
                    5
                )
                .unwrap_err(),
            SearchError::DuckDuckGoBlocked
        );
        assert_eq!(
            engine
                .parse("<p>Unexpected results layout</p>", &engine.endpoint(""), 5)
                .unwrap_err(),
            SearchError::ProviderUnavailable
        );
        let engine = SearchEngine::Wiby;
        assert!(engine
            .parse(
                r#"<blockquote><p class="pin">That's everything I could find.</p></blockquote>"#,
                &engine.endpoint(""),
                5
            )
            .unwrap()
            .is_empty());
        let html = r#"<a class="tlink" href="https://example.org">Result</a><br><p class="url">example.org</p><p>Page extract</p>"#;
        assert_eq!(
            engine.parse(html, &engine.endpoint(""), 1).unwrap()[0].snippet,
            "Page extract"
        );
    }
}
