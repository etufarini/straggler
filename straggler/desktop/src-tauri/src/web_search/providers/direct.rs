use super::{engine_http::*, exa, keenable, parallel};
use crate::{
    web_search::{provider::SearchProvider, tools::search_terms, types::*},
    Result as AppResult,
};
use async_trait::async_trait;
use dom_smoothie::Readability;
use futures_util::future::BoxFuture;
use reqwest::{header, Client, StatusCode};
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::Mutex,
    time::{Duration, Instant},
};
use url::Url;

const TIMEOUT: Duration = Duration::from_secs(5);
const MCP_TIMEOUT: Duration = Duration::from_secs(8);
const DEFAULT_COOLDOWN: Duration = Duration::from_secs(60);

type EngineLookup =
    for<'a> fn(&'a Client, &'a SearchRequest) -> BoxFuture<'a, Result<Vec<SearchHit>, SearchError>>;

struct GeneralEngine {
    info: EngineInfo,
    timeout: Duration,
    lookup: EngineLookup,
}

use SearchEngine::{DuckDuckGo, Exa, Keenable, Parallel, SearchMySite, Wiby, Wikipedia};

const GENERAL_ENGINES: &[GeneralEngine] = &[
    GeneralEngine {
        info: EngineInfo {
            id: DuckDuckGo,
            name: "DuckDuckGo",
            configurable: true,
        },
        timeout: TIMEOUT,
        lookup: |client, request| Box::pin(lookup_web(client, DuckDuckGo, request)),
    },
    GeneralEngine {
        info: EngineInfo {
            id: Keenable,
            name: "Keenable",
            configurable: true,
        },
        timeout: TIMEOUT,
        lookup: |client, request| Box::pin(keenable::search(client, request)),
    },
    GeneralEngine {
        info: EngineInfo {
            id: Exa,
            name: "Exa",
            configurable: true,
        },
        timeout: TIMEOUT,
        lookup: |client, request| Box::pin(exa::search(client, request)),
    },
    GeneralEngine {
        info: EngineInfo {
            id: Parallel,
            name: "Parallel",
            configurable: true,
        },
        timeout: MCP_TIMEOUT,
        lookup: |client, request| Box::pin(parallel::search(client, request)),
    },
];

pub fn engine_catalog() -> Vec<EngineInfo> {
    GENERAL_ENGINES
        .iter()
        .map(|engine| engine.info)
        .chain([
            EngineInfo {
                id: Wiby,
                name: "Wiby",
                configurable: false,
            },
            EngineInfo {
                id: SearchMySite,
                name: "Search My Site",
                configurable: false,
            },
            EngineInfo {
                id: Wikipedia,
                name: "Wikipedia",
                configurable: false,
            },
        ])
        .collect()
}

pub(crate) fn validate_engines(engines: &[SearchEngine]) -> AppResult<()> {
    let mut seen = HashSet::new();
    if engines
        .iter()
        .all(|id| seen.insert(id) && general_engine(*id).is_some())
    {
        Ok(())
    } else {
        Err("Choose each available Direct search engine at most once.".into())
    }
}

fn general_engine(id: SearchEngine) -> Option<&'static GeneralEngine> {
    GENERAL_ENGINES.iter().find(|engine| engine.info.id == id)
}

pub fn info() -> ProviderInfo {
    ProviderInfo {
        id: ProviderId("direct".into()),
        name: "Direct search".into(),
        signup_url: None,
        key_placeholder: None,
        plan_description:
            "No API key required. Choose which search engines can receive your queries.".into(),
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
        let general = general_engine(engine);
        let engine_timeout = general.map_or(TIMEOUT, |engine| engine.timeout);
        let timeout = request.deadline.map_or(engine_timeout, |deadline| {
            engine_timeout.min(deadline.saturating_duration_since(Instant::now()))
        });
        if timeout.is_zero() {
            return Err(SearchOutcome::BudgetExpired);
        }
        let lookup = match general {
            Some(adapter) => (adapter.lookup)(&self.client, request),
            None => Box::pin(lookup_web(&self.client, engine, request)),
        };
        let response = tokio::time::timeout(timeout, lookup)
            .await
            .unwrap_or(Err(SearchError::Timeout));
        let outcome = match response {
            Ok(hits) => return Ok(hits),
            Err(SearchError::DuckDuckGoBlocked | SearchError::EngineBlocked) => {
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
            Err(SearchError::InvalidResponse) => SearchOutcome::InvalidResponse,
            Err(_) => SearchOutcome::Unavailable,
        };
        Err(outcome)
    }
}

async fn lookup_web(
    client: &Client,
    engine: SearchEngine,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    let endpoint = engine.endpoint(&request.query);
    let mut http_request = client.get(endpoint.clone());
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
    let bytes = read_body(response, expected_type).await?;
    let limit = request.max_results as usize;
    tokio::task::spawn_blocking(move || {
        engine.parse(&String::from_utf8_lossy(&bytes), &endpoint, limit)
    })
    .await
    .map_err(|_| SearchError::ProviderUnavailable)?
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
    let limit = request.max_results as usize;
    let mut route = SearchRoute::default();
    for &engine in request.direct_engines() {
        if request.attempted_engines.contains(&engine) {
            continue;
        }
        route.record(engine, lookup(engine).await, limit, None);
        if !route.hits.is_empty() {
            return route;
        }
    }
    // Keep an evidence retry within the authorized general engines. The
    // independent sources are used when the initial lookup has no general hits.
    if !request.attempted_engines.is_empty() {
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
            _ => unreachable!("this engine has a separate adapter"),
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
            _ => unreachable!("this engine uses a different response format"),
        }
        let empty = match self {
            Self::DuckDuckGo => doc.select(".result--no-result, .no-results").exists(),
            Self::SearchMySite => doc
                .select("main, .container")
                .text()
                .contains("No results found"),
            Self::Wiby => doc
                .select("blockquote p.pin")
                .text()
                .contains("That's everything I could find."),
            _ => unreachable!("this engine uses a different response format"),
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
    async fn configured_order_can_bypass_duckduckgo_and_recover_from_engine_failures() {
        for failure in [
            Ok(vec![]),
            Err(SearchOutcome::RateLimited),
            Err(SearchOutcome::Timeout),
            Err(SearchOutcome::InvalidResponse),
        ] {
            let request = SearchRequest {
                direct_engines: Some(vec![Keenable, Exa]),
                ..Default::default()
            };
            let route = search_engines(&request, |engine| {
                std::future::ready(match engine {
                    Keenable => failure.clone(),
                    Exa => Ok(vec![test_hit("https://example.org/")]),
                    _ => panic!("Only the configured engines can receive this query"),
                })
            })
            .await;
            assert_eq!(route.engines, vec![Exa]);
            assert_eq!(
                route.attempts.iter().map(|a| a.engine).collect::<Vec<_>>(),
                vec![Keenable, Exa]
            );
        }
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
                direct_engines: opt_in.then(|| vec![DuckDuckGo, Parallel]),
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
            direct_engines: Some(vec![DuckDuckGo, Parallel]),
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
                _ => unreachable!("no other engines should be called"),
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
        request.direct_engines = None;
        let route = search_engines(&request, |engine| {
            ready(match engine {
                SearchEngine::DuckDuckGo => Err(SearchOutcome::Blocked),
                SearchEngine::Wiby | SearchEngine::SearchMySite => Ok(vec![]),
                SearchEngine::Wikipedia => Ok(vec![test_hit("https://en.wikipedia.org/wiki/Rust")]),
                _ => unreachable!("additional general engines require explicit opt-in"),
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
