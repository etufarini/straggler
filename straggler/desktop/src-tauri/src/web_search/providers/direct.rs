use super::{engine_http::EngineHttp, keenable, parallel};
use crate::{
    web_search::{provider::SearchProvider, rate_limit::DEFAULT_COOLDOWN, types::*},
    Result as AppResult,
};
use async_trait::async_trait;
use futures_util::future::BoxFuture;
use reqwest::Client;
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    sync::Mutex,
    time::{Duration, Instant},
};

const TIMEOUT: Duration = Duration::from_secs(5);
const MCP_TIMEOUT: Duration = Duration::from_secs(8);

type EngineLookup = for<'a> fn(
    &'a EngineHttp,
    &'a SearchRequest,
) -> BoxFuture<'a, Result<Vec<SearchHit>, SearchError>>;

struct DirectEngine {
    info: EngineInfo,
    timeout: Duration,
    max_requests_per_minute: usize,
    lookup: EngineLookup,
}

use SearchEngine::{Keenable, Parallel};

const ENGINES: &[DirectEngine] = &[
    DirectEngine {
        info: EngineInfo {
            id: Keenable,
            name: "Keenable",
        },
        timeout: TIMEOUT,
        max_requests_per_minute: 10,
        lookup: |client, request| Box::pin(keenable::search(client, request)),
    },
    DirectEngine {
        info: EngineInfo {
            id: Parallel,
            name: "Parallel",
        },
        timeout: MCP_TIMEOUT,
        // A lookup can use three POSTs, including its handshake.
        max_requests_per_minute: 24,
        lookup: |client, request| Box::pin(parallel::search(client, request)),
    },
];

pub fn engine_catalog() -> Vec<EngineInfo> {
    ENGINES.iter().map(|engine| engine.info).collect()
}

pub(crate) fn supports_engine(id: SearchEngine) -> bool {
    engine_adapter(id).is_some()
}

pub(crate) fn validate_engines(engines: &[SearchEngine]) -> AppResult<()> {
    let mut seen = HashSet::new();
    if engines
        .iter()
        .all(|id| seen.insert(id) && supports_engine(*id))
    {
        Ok(())
    } else {
        Err("Choose each available Direct search engine at most once.".into())
    }
}

fn engine_adapter(id: SearchEngine) -> Option<&'static DirectEngine> {
    ENGINES.iter().find(|engine| engine.info.id == id)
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
    clients: HashMap<SearchEngine, EngineHttp>,
    cooldowns: Mutex<HashMap<SearchEngine, Instant>>,
}

impl Direct {
    pub fn new() -> AppResult<Self> {
        let client = Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .connect_timeout(Duration::from_secs(3))
            .timeout(TIMEOUT)
            .user_agent("Straggler desktop")
            .build()
            .map_err(|_| "Cannot prepare the direct search client.")?;
        Ok(Self {
            clients: ENGINES
                .iter()
                .map(|engine| {
                    (
                        engine.info.id,
                        EngineHttp::new(client.clone(), engine.max_requests_per_minute),
                    )
                })
                .collect(),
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
        let adapter = engine_adapter(engine).ok_or(SearchOutcome::Unavailable)?;
        let engine_timeout = adapter.timeout;
        let timeout = request.deadline.map_or(engine_timeout, |deadline| {
            engine_timeout.min(deadline.saturating_duration_since(Instant::now()))
        });
        if timeout.is_zero() {
            return Err(SearchOutcome::BudgetExpired);
        }
        let client = self
            .clients
            .get(&engine)
            .ok_or(SearchOutcome::Unavailable)?;
        let lookup = (adapter.lookup)(client, request);
        let response = tokio::time::timeout(timeout, lookup)
            .await
            .unwrap_or(Err(SearchError::Timeout));
        let outcome = match response {
            Ok(hits) => return Ok(hits),
            Err(SearchError::EngineBlocked) => {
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
        if request.direct_engines().is_empty() {
            return Err(SearchError::NoSearchEngines);
        }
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
}

async fn search_engines<Fut>(
    request: &SearchRequest,
    lookup: impl Fn(SearchEngine) -> Fut,
) -> SearchRoute
where
    Fut: Future<Output = Result<Vec<SearchHit>, SearchOutcome>>,
{
    let mut route = SearchRoute::default();
    for &engine in request.direct_engines() {
        if request.attempted_engines.contains(&engine) {
            continue;
        }
        let outcome = match lookup(engine).await {
            Err(outcome) => outcome,
            Ok(hits) if hits.is_empty() => SearchOutcome::NoResults,
            Ok(mut hits) => {
                hits.truncate(request.max_results as usize);
                let count = hits.len();
                route.hits = hits;
                route.engines.push(engine);
                SearchOutcome::Results { count }
            }
        };
        route.attempts.push(SearchAttempt { engine, outcome });
        if !route.hits.is_empty() {
            break;
        }
    }
    route
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::future::ready;
    use url::Url;

    #[tokio::test]
    async fn a_search_skips_engines_in_cooldown_or_after_the_deadline() {
        let provider = Direct::new().unwrap();
        provider.pause_engine(Keenable, DEFAULT_COOLDOWN);
        let request = SearchRequest {
            deadline: Some(Instant::now()),
            ..Default::default()
        };
        assert_eq!(
            provider.attempt(Keenable, &request).await.unwrap_err(),
            SearchOutcome::CoolingDown
        );
        assert_eq!(
            provider.attempt(Parallel, &request).await.unwrap_err(),
            SearchOutcome::BudgetExpired
        );
        assert_eq!(
            provider
                .attempt(SearchEngine::DuckDuckGo, &request)
                .await
                .unwrap_err(),
            SearchOutcome::Unavailable
        );
    }

    #[tokio::test]
    async fn an_empty_selection_has_no_search_route() {
        let request = SearchRequest {
            query: "public query".into(),
            ..Default::default()
        };
        let route = search_engines(&request, |_| ready(Ok(vec![]))).await;
        assert!(route.attempts.is_empty());
        assert_eq!(
            Direct::new().unwrap().search(&request).await.unwrap_err(),
            SearchError::NoSearchEngines
        );
    }

    #[tokio::test]
    async fn only_enabled_engines_are_tried_in_order_until_one_returns_results() {
        for failure in [
            Ok(vec![]),
            Err(SearchOutcome::Blocked),
            Err(SearchOutcome::RateLimited),
            Err(SearchOutcome::Timeout),
        ] {
            for engines in [
                vec![Keenable],
                vec![Keenable, Parallel],
                vec![Parallel, Keenable],
            ] {
                let request = SearchRequest {
                    direct_engines: engines.clone(),
                    ..Default::default()
                };
                let expected_first = engines[0];
                let route = search_engines(&request, |engine| {
                    ready(match engine {
                        Keenable => failure.clone(),
                        Parallel => Ok(vec![SearchHit::new(
                            "Fixture result".into(),
                            Url::parse("https://example.org/").unwrap(),
                            "Fixture snippet",
                        )
                        .unwrap()]),
                        _ => panic!("a retired engine was queried"),
                    })
                })
                .await;
                assert_eq!(route.attempts[0].engine, expected_first);
                assert_eq!(
                    route
                        .attempts
                        .iter()
                        .map(|attempt| attempt.engine)
                        .collect::<Vec<_>>(),
                    if expected_first == Parallel {
                        vec![Parallel]
                    } else {
                        engines.clone()
                    },
                );
                if engines.contains(&Parallel) {
                    assert_eq!(route.engines, [Parallel]);
                    assert_eq!(route.hits.len(), 1);
                } else {
                    assert!(route.hits.is_empty());
                }
            }
        }
    }

    #[tokio::test]
    async fn an_evidence_retry_skips_engines_already_tried() {
        let request = SearchRequest {
            direct_engines: vec![Keenable, Parallel],
            attempted_engines: vec![Keenable],
            ..Default::default()
        };
        let route = search_engines(&request, |engine| {
            assert_eq!(engine, Parallel);
            ready(Err(SearchOutcome::RateLimited))
        })
        .await;
        assert_eq!(route.attempts.len(), 1);
        assert_eq!(route.attempts[0].outcome, SearchOutcome::RateLimited);
    }
}
