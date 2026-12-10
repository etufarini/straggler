use super::{rate_limit, types::*};
use std::{
    collections::{HashMap, VecDeque},
    time::{Duration, Instant},
};

const CACHE_TTL: Duration = Duration::from_secs(15 * 60);
const DIRECT_NETWORK_TIME: Duration = Duration::from_secs(20);
const CONTENT_WINDOW: Duration = Duration::from_secs(60);
const USAGE_WINDOW: Duration = Duration::from_secs(10 * 60);
const AUTO_USAGE_INTERVAL: Duration = Duration::from_secs(2 * 60);
const EXHAUSTED_COOLDOWN: Duration = Duration::from_secs(5 * 60);

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum RequestGroup {
    Content,
    Usage,
}

struct Cooldown {
    until: Instant,
    error: SearchError,
}

pub(super) fn normalized_query(query: &str) -> String {
    query
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase()
}
#[derive(Default)]
pub struct Budget {
    cache: HashMap<(ProviderId, SearchRequest), (Instant, SearchResponse)>,
    quotas: HashMap<ProviderId, QuotaStatus>,
    content_requests: HashMap<ProviderId, VecDeque<Instant>>,
    quota_reads: HashMap<ProviderId, VecDeque<Instant>>,
    cooldowns: HashMap<(ProviderId, RequestGroup), Cooldown>,
}
impl Budget {
    fn key(provider: &ProviderId, request: &SearchRequest) -> (ProviderId, SearchRequest) {
        let mut request = request.clone();
        request.query = normalized_query(&request.query);
        request.deadline = None;
        request.include_domains.sort();
        request.include_domains.dedup();
        request.exclude_domains.sort();
        request.exclude_domains.dedup();
        (provider.clone(), request)
    }
    pub fn cached(
        &mut self,
        provider: &ProviderId,
        request: &SearchRequest,
    ) -> Option<SearchResponse> {
        self.cache.retain(|_, (time, _)| time.elapsed() < CACHE_TTL);
        self.cache
            .get(&Self::key(provider, request))
            .map(|(_, response)| {
                let mut response = response.clone();
                response.query = request.query.clone();
                response.cost_units = Some(0);
                response
            })
    }
    pub fn remember(&mut self, request: &SearchRequest, response: SearchResponse) {
        self.charge(&response.provider, response.cost_units.unwrap_or(0));
        if self.cache.len() >= 128 {
            self.cache.clear();
        }
        self.cache.insert(
            Self::key(&response.provider, request),
            (Instant::now(), response),
        );
    }
    pub(super) fn check_cooldown(
        &mut self,
        provider: &ProviderId,
        group: RequestGroup,
    ) -> Result<(), SearchError> {
        let key = (provider.clone(), group);
        let Some(cooldown) = self.cooldowns.get(&key) else {
            return Ok(());
        };
        let remaining = cooldown.until.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            self.cooldowns.remove(&key);
            return Ok(());
        }
        Err(match cooldown.error {
            SearchError::RateLimited { .. } => SearchError::RateLimited {
                retry_after_s: Some(rate_limit::whole_seconds(remaining)),
            },
            _ => cooldown.error.clone(),
        })
    }
    pub(super) fn record_error(
        &mut self,
        provider: &ProviderId,
        group: RequestGroup,
        error: &SearchError,
    ) {
        let delay = match error {
            SearchError::RateLimited { retry_after_s } => retry_after_s
                .map(|seconds| Duration::from_secs(u64::from(seconds)))
                .unwrap_or(rate_limit::DEFAULT_COOLDOWN),
            SearchError::QuotaExhausted if group == RequestGroup::Content => EXHAUSTED_COOLDOWN,
            _ => return,
        };
        if let Some(until) = Instant::now().checked_add(delay) {
            self.cooldowns.insert(
                (provider.clone(), group),
                Cooldown {
                    until,
                    error: error.clone(),
                },
            );
        }
    }
    pub fn charge(&mut self, provider: &ProviderId, units: u32) {
        if let Some(quota) = self.quotas.get_mut(provider) {
            quota.used = quota.used.saturating_add(units);
        }
    }
    pub fn clear_cache(&mut self) {
        self.cache.clear();
    }
    pub(super) fn clear_credentials(&mut self, provider: &ProviderId) {
        self.cache.retain(|(id, _), _| id != provider);
        self.quotas.remove(provider);
        // A replacement key can belong to the same organization and share HTTP limits.
        let content = (provider.clone(), RequestGroup::Content);
        if self
            .cooldowns
            .get(&content)
            .is_some_and(|cooldown| cooldown.error == SearchError::QuotaExhausted)
        {
            self.cooldowns.remove(&content);
        }
    }
    pub fn quota(&self, provider: &ProviderId) -> Option<QuotaStatus> {
        self.quotas.get(provider).cloned()
    }
    pub fn set_quota(&mut self, provider: ProviderId, quota: Option<QuotaStatus>) {
        self.quotas.remove(&provider);
        if let Some(quota) = quota {
            self.quotas.insert(provider, quota);
        }
    }

    pub(super) fn reserve_content_request(
        &mut self,
        provider: &ProviderId,
    ) -> Result<(), SearchError> {
        self.check_cooldown(provider, RequestGroup::Content)?;
        let now = Instant::now();
        let requests = self.content_requests.entry(provider.clone()).or_default();
        requests.retain(|start| now.duration_since(*start) < CONTENT_WINDOW);
        // Leave headroom for traffic from other clients on the account.
        if requests.len() >= 30 {
            return Err(SearchError::RateLimited {
                retry_after_s: Some(rate_limit::whole_seconds(
                    requests[0] + CONTENT_WINDOW - now,
                )),
            });
        }
        requests.push_back(now);
        Ok(())
    }

    pub(super) fn reserve_usage_read(
        &mut self,
        provider: &ProviderId,
        automatic: bool,
    ) -> Result<bool, SearchError> {
        self.check_cooldown(provider, RequestGroup::Usage)?;
        let now = Instant::now();
        let reads = self.quota_reads.entry(provider.clone()).or_default();
        reads.retain(|time| now.duration_since(*time) < USAGE_WINDOW);
        if automatic
            && reads
                .back()
                .is_some_and(|last| now.duration_since(*last) < AUTO_USAGE_INTERVAL)
        {
            return Ok(false);
        }
        if reads.len() >= 10 {
            return Err(SearchError::RateLimited {
                retry_after_s: Some(rate_limit::whole_seconds(reads[0] + USAGE_WINDOW - now)),
            });
        }
        reads.push_back(now);
        Ok(true)
    }
}
pub struct TurnBudget {
    searches: u8,
    limit: u8,
    fetches: u8,
    network_remaining: Duration,
}
impl TurnBudget {
    pub fn new(limit: u8) -> Self {
        Self {
            searches: 0,
            limit: limit.clamp(1, 5),
            fetches: 0,
            network_remaining: DIRECT_NETWORK_TIME,
        }
    }
    pub fn search(&mut self) -> bool {
        if self.searches >= self.limit {
            return false;
        }
        self.searches += 1;
        true
    }
    pub fn fetch(&mut self) -> bool {
        if self.fetches >= 5 {
            return false;
        }
        self.fetches += 1;
        true
    }

    pub fn fetch_automatically(&mut self) -> bool {
        // Keep one of the five page reads available for a specific model-requested source.
        self.fetches < 4 && self.fetch()
    }

    pub fn deadline(&self, started: Instant) -> Instant {
        started + self.network_remaining
    }

    pub fn spend_network_time(&mut self, elapsed: Duration) {
        self.network_remaining = self.network_remaining.saturating_sub(elapsed);
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_cache_expiry_filters_and_quota() {
        let mut turn = TurnBudget::new(3);
        assert!(turn.search());
        assert!(turn.search());
        assert!(turn.search());
        assert!(!turn.search());
        for _ in 0..5 {
            assert!(turn.fetch());
        }
        assert!(!turn.fetch());
        let id = ProviderId("test".into());
        let request = SearchRequest {
            query: "  Hello   WORLD ".into(),
            ..Default::default()
        };
        let response = SearchResponse {
            query: request.query.clone(),
            hits: vec![],
            provider: id.clone(),
            engines: vec![],
            attempts: vec![],
            elapsed_ms: 1,
            cost_units: Some(1),
        };
        let mut budget = Budget::default();
        budget.set_quota(
            id.clone(),
            Some(QuotaStatus {
                used: 2,
                limit: Some(10),
                resets_on: None,
            }),
        );
        budget.remember(&request, response);
        assert_eq!(budget.quota(&id).unwrap().used, 3);
        let same = SearchRequest {
            query: "hello world".into(),
            ..Default::default()
        };
        assert_eq!(budget.cached(&id, &same).unwrap().cost_units, Some(0));
        assert!(budget.cached(&ProviderId("other".into()), &same).is_none());
        assert!(budget
            .cached(
                &id,
                &SearchRequest {
                    recency: Some(Recency::Day),
                    ..same.clone()
                }
            )
            .is_none());
        budget.cache.values_mut().next().unwrap().0 = Instant::now() - CACHE_TTL;
        assert!(budget.cached(&id, &same).is_none());
        let content = RequestGroup::Content;
        budget.record_error(
            &id,
            content,
            &SearchError::RateLimited {
                retry_after_s: Some(60),
            },
        );
        assert!(matches!(
            budget.check_cooldown(&id, content),
            Err(SearchError::RateLimited {
                retry_after_s: Some(1..=60)
            })
        ));
        budget
            .cooldowns
            .get_mut(&(id.clone(), content))
            .unwrap()
            .until = Instant::now() - Duration::from_secs(1);
        assert!(budget.check_cooldown(&id, content).is_ok());
        assert!(budget.reserve_usage_read(&id, true).unwrap());
        assert!(!budget.reserve_usage_read(&id, true).unwrap());
        for _ in 1..10 {
            assert!(budget.reserve_usage_read(&id, false).unwrap());
        }
        assert!(matches!(
            budget.reserve_usage_read(&id, false),
            Err(SearchError::RateLimited { .. })
        ));
    }

    #[test]
    fn content_windows_and_exhaustion_are_independent_of_usage() {
        let id = ProviderId("test".into());
        let mut budget = Budget::default();
        for _ in 0..30 {
            assert!(budget.reserve_content_request(&id).is_ok());
        }
        assert!(matches!(
            budget.reserve_content_request(&id),
            Err(SearchError::RateLimited { .. })
        ));
        assert!(budget.reserve_usage_read(&id, false).unwrap());
        budget.content_requests.get_mut(&id).unwrap().clear();
        budget.record_error(&id, RequestGroup::Content, &SearchError::QuotaExhausted);
        assert_eq!(
            budget.reserve_content_request(&id),
            Err(SearchError::QuotaExhausted)
        );
        assert!(budget.reserve_usage_read(&id, false).unwrap());
        budget.clear_credentials(&id);
        assert!(budget.reserve_content_request(&id).is_ok());
    }
}
