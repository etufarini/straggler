pub mod provider;
pub mod types;
pub mod providers {
    pub mod direct;
    mod engine_http;
    mod keenable;
    mod mcp_http;
    pub mod mock;
    mod parallel;
    pub mod tavily;
}
pub mod budget;
pub mod citations;
#[cfg(test)]
mod contract_tests;
pub mod fetch_local;
mod rate_limit;
pub mod registry;
pub mod tools;

use crate::{huggingface::credentials::TokenStore, preferences::UiPreferences, Result};
use budget::RequestGroup;
use provider::SearchProvider;
use serde::Serialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use types::*;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchStatus {
    pub providers: Vec<ProviderInfo>,
    pub direct_engines: Vec<EngineInfo>,
    pub selected: ProviderId,
    pub saved: bool,
    pub available: bool,
    pub error: Option<String>,
    pub error_kind: Option<String>,
    pub quota: Option<QuotaStatus>,
}
#[derive(Default)]
pub struct WebSearchService {
    budget: Mutex<budget::Budget>,
    pages: fetch_local::PageReader,
    operation: tokio::sync::Mutex<()>,
    direct: tokio::sync::OnceCell<Arc<dyn SearchProvider>>,
    provider_override: Option<Arc<dyn SearchProvider>>,
    key_override: Option<Arc<dyn TokenStore>>,
}
impl WebSearchService {
    // Explicit injection keeps contract and lifecycle tests independent of credentials and remote services.
    pub fn with_provider(provider: Arc<dyn SearchProvider>) -> Self {
        Self {
            provider_override: Some(provider),
            ..Self::default()
        }
    }

    pub fn with_provider_and_keys(
        provider: Arc<dyn SearchProvider>,
        keys: Arc<dyn TokenStore>,
    ) -> Self {
        Self {
            provider_override: Some(provider),
            key_override: Some(keys),
            ..Self::default()
        }
    }
    fn keys(&self, id: &ProviderId) -> Arc<dyn TokenStore> {
        self.key_override
            .clone()
            .unwrap_or_else(|| Arc::new(registry::SearchKeyStore::new(id)))
    }
    pub fn clear_cache(&self) -> Result<()> {
        self.budget.lock().map_err(|e| e.to_string())?.clear_cache();
        Ok(())
    }
    pub async fn configured_provider(&self, id: &ProviderId) -> Result<Arc<dyn SearchProvider>> {
        if self.key_override.is_none() {
            if let Some(provider) = &self.provider_override {
                return Ok(provider.clone());
            }
        }
        if *id == registry::default_provider() {
            if let Some(provider) = &self.provider_override {
                return Ok(provider.clone());
            }
            return self
                .direct
                .get_or_try_init(|| async { registry::create(id, None) })
                .await
                .cloned();
        }
        if *id != registry::tavily_provider() {
            return Err("The selected web search service is unavailable.".into());
        }
        let store = self.keys(id);
        let key = tokio::task::spawn_blocking(move || store.read())
            .await
            .map_err(|_| "The system keychain task failed.")??
            .ok_or("not_configured")?;
        if let Some(provider) = &self.provider_override {
            return Ok(provider.clone());
        }
        registry::create(id, Some(key))
    }
    async fn tavily_key_status(&self) -> (bool, Option<String>) {
        if self.provider_override.is_some() && self.key_override.is_none() {
            return (true, None);
        }
        let store = self.keys(&registry::tavily_provider());
        let status = tokio::task::spawn_blocking(move || store.status())
            .await
            .map_err(|_| "The system keychain task failed.".to_owned())
            .and_then(|result| result);
        crate::credentials::status_details(status)
    }

    fn selected_provider(preferred: &ProviderId, saved: bool) -> ProviderId {
        // Before Direct search existed, preferences saved Tavily even when it had no key.
        if *preferred == registry::tavily_provider() && !saved {
            registry::default_provider()
        } else {
            preferred.clone()
        }
    }

    pub async fn effective_provider(&self, preferred: &ProviderId) -> ProviderId {
        if *preferred != registry::tavily_provider() {
            return preferred.clone();
        }
        let (saved, _) = self.tavily_key_status().await;
        Self::selected_provider(preferred, saved)
    }

    pub async fn status(&self, preferences: &UiPreferences, refresh: bool) -> SearchStatus {
        let tavily = registry::tavily_provider();
        let (saved, error) = self.tavily_key_status().await;
        let selected = Self::selected_provider(&preferences.web_search_provider, saved);
        let available = if selected == registry::default_provider() {
            !preferences.direct_engines().is_empty()
        } else {
            selected == tavily && saved
        };
        let mut status = SearchStatus {
            providers: registry::providers(),
            direct_engines: providers::direct::engine_catalog(),
            selected,
            saved,
            available,
            error,
            error_kind: None,
            quota: self
                .budget
                .lock()
                .ok()
                .and_then(|budget| budget.quota(&tavily)),
        };
        if refresh && saved {
            match self.configured_provider(&tavily).await {
                Ok(provider) => match self.refresh_quota(provider.as_ref(), &tavily, false).await {
                    Ok(quota) => status.quota = quota,
                    Err(error) => status.error_kind = Some(error.kind().into()),
                },
                Err(error) => status.error = Some(error),
            }
        }
        status
    }
    pub async fn save_key(
        &self,
        preferences: &UiPreferences,
        key: Option<String>,
    ) -> Result<SearchStatus> {
        let id = &registry::tavily_provider();
        let _operation = self.operation.lock().await;
        let quota = if let Some(key) = &key {
            if key.is_empty() || key.len() > 4096 || key.chars().any(char::is_whitespace) {
                return Err("Enter a valid web search API key.".into());
            }
            let provider = self
                .provider_override
                .clone()
                .map(Ok)
                .unwrap_or_else(|| registry::create(id, Some(key.clone())))?;
            self.budget
                .lock()
                .map_err(|e| e.to_string())?
                .reserve_usage_read(id, false)
                .map_err(|error| error.kind().to_owned())?;
            let verification = if provider.capabilities().quota {
                provider.quota().await
            } else {
                provider.verify().await.map(|()| None)
            };
            if let Err(error) = &verification {
                self.record_error(id, RequestGroup::Usage, error)
                    .map_err(|error| error.kind().to_owned())?;
            }
            verification.map_err(|error| error.kind().to_owned())?
        } else {
            None
        };
        let store = self.keys(id);
        tokio::task::spawn_blocking(move || store.write(key.as_deref()))
            .await
            .map_err(|_| "The system keychain task failed.")??;
        {
            let mut budget = self.budget.lock().map_err(|e| e.to_string())?;
            budget.clear_credentials(id);
            budget.set_quota(id.clone(), quota);
        }
        Ok(self.status(preferences, false).await)
    }

    fn record_error(
        &self,
        id: &ProviderId,
        group: RequestGroup,
        error: &SearchError,
    ) -> std::result::Result<(), SearchError> {
        self.budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .record_error(id, group, error);
        Ok(())
    }
    pub async fn search(
        &self,
        provider: &dyn SearchProvider,
        request: &SearchRequest,
    ) -> std::result::Result<(SearchResponse, bool), SearchError> {
        self.search_with_cache(provider, request, true).await
    }

    // Bots own their snapshots. Share cooldowns and billing with chat, never results.
    pub(crate) async fn search_with_cache(
        &self,
        provider: &dyn SearchProvider,
        request: &SearchRequest,
        shared: bool,
    ) -> std::result::Result<(SearchResponse, bool), SearchError> {
        request.validate()?;
        let _operation = match request.deadline {
            Some(deadline) => tokio::time::timeout_at(deadline.into(), self.operation.lock())
                .await
                .map_err(|_| SearchError::Timeout)?,
            None => self.operation.lock().await,
        };
        let mut request = request.clone();
        let id = provider.id();
        let caps = provider.capabilities();
        if !caps.recency && request.recency.take().is_some() {
            eprintln!("Web search: recency filter ignored by selected service.");
        }
        if !caps.region && request.region.take().is_some() {
            eprintln!("Web search: region filter ignored by selected service.");
        }
        if !caps.domain_filters
            && (!request.include_domains.is_empty() || !request.exclude_domains.is_empty())
        {
            eprintln!("Web search: domain filters ignored by selected service.");
            request.include_domains.clear();
            request.exclude_domains.clear();
        }
        if shared {
            if let Some(response) = self
                .budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?
                .cached(&id, &request)
            {
                return Ok((response, true));
            }
        }
        let direct = id == registry::default_provider();
        if !direct {
            self.budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?
                .reserve_content_request(&id)?;
        }
        let response = match provider.search(&request).await {
            Ok(response) => response,
            Err(error) => {
                // Direct search tracks cooldowns by engine so one engine cannot pause its alternatives.
                if !direct {
                    self.record_error(&id, RequestGroup::Content, &error)?;
                }
                return Err(error);
            }
        };
        // A Direct search with no sources should be retried after an engine recovers.
        if !shared {
            self.budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?
                .charge(&id, response.cost_units.unwrap_or(0));
        } else if response.attempts.is_empty() || !response.hits.is_empty() {
            self.budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?
                .remember(&request, response.clone());
        }
        Ok((response, false))
    }
    pub(crate) async fn reference_page(
        &self,
        url: &url::Url,
    ) -> std::result::Result<PageContent, SearchError> {
        if let Some(provider) = &self.provider_override {
            return provider.fetch(url).await;
        }
        self.pages.fetch(url, 2048).await
    }

    pub async fn read_page(
        &self,
        provider: &dyn SearchProvider,
        url: &url::Url,
        budget: usize,
        allow_extract: bool,
    ) -> std::result::Result<PageContent, SearchError> {
        // An injected provider supplies its own page fixtures, including integration tests.
        if self.provider_override.is_some() {
            return self.fetch_from_provider(provider, url).await;
        }
        match self.pages.fetch(url, budget).await {
            Ok(page) => Ok(page),
            Err(
                error @ (SearchError::InvalidRequest(_)
                | SearchError::RateLimited { .. }
                | SearchError::EngineBlocked),
            ) => Err(error),
            Err(_) if allow_extract && provider.capabilities().fetch => {
                self.fetch_from_provider(provider, url).await
            }
            Err(error) => Err(error),
        }
    }

    async fn fetch_from_provider(
        &self,
        provider: &dyn SearchProvider,
        url: &url::Url,
    ) -> std::result::Result<PageContent, SearchError> {
        validate_url(url)?;
        let _operation = self.operation.lock().await;
        let id = provider.id();
        self.budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .reserve_content_request(&id)?;
        match provider.fetch(url).await {
            Ok(page) => {
                self.budget
                    .lock()
                    .map_err(|_| SearchError::ProviderUnavailable)?
                    .charge(&id, page.cost_units.unwrap_or(0));
                Ok(page)
            }
            Err(error) => {
                self.record_error(&id, RequestGroup::Content, &error)?;
                Err(error)
            }
        }
    }

    async fn refresh_quota(
        &self,
        provider: &dyn SearchProvider,
        id: &ProviderId,
        automatic: bool,
    ) -> std::result::Result<Option<QuotaStatus>, SearchError> {
        if !provider.capabilities().quota {
            return Ok(None);
        }
        let _operation = self.operation.lock().await;
        {
            let mut budget = self
                .budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?;
            if !budget.reserve_usage_read(id, automatic)? {
                return Ok(budget.quota(id));
            }
        }
        let quota = match provider.quota().await {
            Ok(quota) => quota,
            Err(error) => {
                self.record_error(id, RequestGroup::Usage, &error)?;
                return Err(error);
            }
        };
        self.budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .set_quota(id.clone(), quota.clone());
        Ok(quota)
    }

    pub(crate) async fn quota_after_turn(
        &self,
        provider: &dyn SearchProvider,
        id: &ProviderId,
        used_credits: bool,
    ) -> Option<QuotaStatus> {
        if used_credits {
            // Usage is advisory. A slow endpoint should not delay completing an answer.
            if let Ok(Ok(quota)) = tokio::time::timeout(
                Duration::from_secs(2),
                self.refresh_quota(provider, id, true),
            )
            .await
            {
                return quota;
            }
        }
        self.budget.lock().ok()?.quota(id)
    }
}

pub mod turn;

#[cfg(test)]
mod service_tests {
    use super::*;
    use providers::mock::MockProvider;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[tokio::test]
    async fn direct_search_is_available_without_a_key_and_legacy_tavily_keys_keep_their_selection()
    {
        let keys = Arc::new(registry::MemoryKeyStore::default());
        let provider = Arc::new(MockProvider::default());
        let service = WebSearchService::with_provider_and_keys(provider, keys.clone());
        let tavily = registry::tavily_provider();
        let direct = registry::default_provider();
        assert_eq!(service.effective_provider(&tavily).await, direct);
        let mut preferences = UiPreferences::default();
        assert!(!service.status(&preferences, false).await.available);
        preferences.direct_search_engines = Some(vec![SearchEngine::Keenable]);
        let status = service.status(&preferences, false).await;
        assert!(status.available);
        assert!(!status.saved);
        assert_eq!(status.selected, direct);
        assert!(service.configured_provider(&direct).await.is_ok());
        keys.write(Some("sample-tavily-token")).unwrap();
        assert_eq!(service.effective_provider(&tavily).await, tavily);
        assert_eq!(service.effective_provider(&direct).await, direct);
        assert!(service.configured_provider(&tavily).await.is_ok());
    }

    #[tokio::test]
    async fn extracts_page_content_for_models_without_tool_calls() {
        let provider = Arc::new(MockProvider::default());
        let service = WebSearchService::with_provider(provider.clone());
        let mut turn = turn::SearchTurn::new(uuid::Uuid::new_v4(), 3, 8000, true);
        let snippets = turn
            .search(&service, provider.as_ref(), "fixture question", &mut |_| {
                Ok(())
            })
            .await
            .unwrap();
        assert!(!snippets.contains("cobalt"));
        let pages = turn
            .read_top_results(&service, provider.as_ref(), &mut |_| Ok(()))
            .await
            .unwrap();
        assert!(pages.contains("source [1]"));
        assert!(pages.contains("cobalt"));
        assert_eq!(turn.summary.read_sources, vec![1]);
    }

    #[tokio::test]
    async fn rejected_keys_keep_the_previous_secret_and_status_never_returns_it() {
        let keys = Arc::new(registry::MemoryKeyStore(Mutex::new(Some(
            "previous-secret".into(),
        ))));
        let service = WebSearchService::with_provider_and_keys(
            Arc::new(MockProvider {
                failure: Some(SearchError::InvalidCredentials),
                ..Default::default()
            }),
            keys.clone(),
        );
        assert_eq!(
            service
                .save_key(&UiPreferences::default(), Some("rejected-secret".into()))
                .await
                .unwrap_err(),
            "invalid_credentials"
        );
        assert_eq!(keys.read().unwrap().as_deref(), Some("previous-secret"));
        let status = service.status(&UiPreferences::default(), false).await;
        assert!(status.saved);
        let json = serde_json::to_string(&status).unwrap();
        assert!(!json.contains("previous-secret"));
        assert!(!json.contains("rejected-secret"));
        let status = service
            .save_key(&UiPreferences::default(), None)
            .await
            .unwrap();
        assert!(!status.saved);
        assert!(keys.read().unwrap().is_none());
    }

    #[tokio::test]
    async fn verified_keys_stay_in_the_store_and_unsupported_filters_are_ignored() {
        let keys = Arc::new(registry::MemoryKeyStore::default());
        let service = WebSearchService::with_provider_and_keys(
            Arc::new(MockProvider::default()),
            keys.clone(),
        );
        let id = registry::tavily_provider();
        assert!(!service.status(&UiPreferences::default(), false).await.saved);
        assert!(
            service
                .save_key(&UiPreferences::default(), Some("new-secret".into()))
                .await
                .unwrap()
                .saved
        );
        assert_eq!(keys.read().unwrap().as_deref(), Some("new-secret"));
        let provider = service.configured_provider(&id).await.unwrap();
        let request = SearchRequest {
            query: "same".into(),
            recency: Some(Recency::Day),
            region: Some(CountryCode("IT".into())),
            include_domains: vec!["example.org".into()],
            ..Default::default()
        };
        assert!(!service.search(provider.as_ref(), &request).await.unwrap().1);
        assert!(
            service
                .search(
                    provider.as_ref(),
                    &SearchRequest {
                        query: "same".into(),
                        ..Default::default()
                    }
                )
                .await
                .unwrap()
                .1
        );
    }

    struct LockedStore;
    impl TokenStore for LockedStore {
        fn status(&self) -> Result<crate::credentials::CredentialStatus> {
            Ok(crate::credentials::CredentialStatus::Saved)
        }
        fn read(&self) -> Result<Option<String>> {
            Err("The system keychain is locked.".into())
        }
        fn write(&self, _: Option<&str>) -> Result<()> {
            Err("The system keychain is locked.".into())
        }
    }
    #[tokio::test]
    async fn keychain_storage_failures_are_explicit() {
        let service = WebSearchService::with_provider_and_keys(
            Arc::new(MockProvider::default()),
            Arc::new(LockedStore),
        );
        let status = service.status(&UiPreferences::default(), false).await;
        assert!(status.saved);
        assert!(status.error.is_none());
        let status = service.status(&UiPreferences::default(), true).await;
        assert!(status.saved);
        assert_eq!(
            status.error.as_deref(),
            Some("The system keychain is locked.")
        );
        assert_eq!(
            service
                .save_key(&UiPreferences::default(), Some("new-secret".into()))
                .await
                .unwrap_err(),
            "The system keychain is locked."
        );
    }
    struct LimitedProvider {
        id: ProviderId,
        searches: AtomicUsize,
        extracts: AtomicUsize,
        usage_reads: AtomicUsize,
        search_error: Option<SearchError>,
        extract_error: Option<SearchError>,
        usage_error: Option<SearchError>,
    }

    impl LimitedProvider {
        fn new(id: ProviderId) -> Self {
            Self {
                id,
                searches: AtomicUsize::new(0),
                extracts: AtomicUsize::new(0),
                usage_reads: AtomicUsize::new(0),
                search_error: None,
                extract_error: None,
                usage_error: None,
            }
        }
    }

    #[async_trait::async_trait]
    impl SearchProvider for LimitedProvider {
        fn id(&self) -> ProviderId {
            self.id.clone()
        }
        fn capabilities(&self) -> Capabilities {
            Capabilities {
                fetch: true,
                quota: true,
                ..Capabilities::default()
            }
        }
        async fn search(
            &self,
            request: &SearchRequest,
        ) -> std::result::Result<SearchResponse, SearchError> {
            self.searches.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = &self.search_error {
                return Err(error.clone());
            }
            let mut response = MockProvider::default().search(request).await?;
            response.provider = self.id();
            response.cost_units = Some(1);
            Ok(response)
        }
        async fn fetch(&self, url: &url::Url) -> std::result::Result<PageContent, SearchError> {
            self.extracts.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = &self.extract_error {
                return Err(error.clone());
            }
            MockProvider::default().fetch(url).await
        }
        async fn quota(&self) -> std::result::Result<Option<QuotaStatus>, SearchError> {
            self.usage_reads.fetch_add(1, Ordering::SeqCst);
            if let Some(error) = &self.usage_error {
                return Err(error.clone());
            }
            Ok(Some(QuotaStatus {
                used: 5,
                limit: Some(1000),
                resets_on: None,
            }))
        }
        async fn verify(&self) -> std::result::Result<(), SearchError> {
            Ok(())
        }
    }
    #[tokio::test]
    async fn retry_after_prevents_another_remote_request() {
        let provider = LimitedProvider {
            search_error: Some(SearchError::RateLimited {
                retry_after_s: Some(60),
            }),
            ..LimitedProvider::new(registry::tavily_provider())
        };
        let service = WebSearchService::default();
        let request = SearchRequest {
            query: "retry".into(),
            ..Default::default()
        };
        assert!(matches!(
            service.search(&provider, &request).await,
            Err(SearchError::RateLimited { .. })
        ));
        assert!(matches!(
            service.search(&provider, &request).await,
            Err(SearchError::RateLimited { .. })
        ));
        assert!(matches!(
            service
                .fetch_from_provider(&provider, &"https://example.org/source".parse().unwrap())
                .await,
            Err(SearchError::RateLimited { .. })
        ));
        assert_eq!(provider.searches.load(Ordering::SeqCst), 1);
        assert_eq!(provider.extracts.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn extract_limits_stop_new_searches_and_preserve_cached_results_and_usage() {
        let id = registry::tavily_provider();
        let provider = Arc::new(LimitedProvider {
            extract_error: Some(SearchError::RateLimited {
                retry_after_s: Some(120),
            }),
            ..LimitedProvider::new(id.clone())
        });
        let service = WebSearchService::with_provider(provider.clone());
        let request = SearchRequest {
            query: "first query".into(),
            ..Default::default()
        };
        assert!(!service.search(provider.as_ref(), &request).await.unwrap().1);
        let url = "https://example.org/source".parse().unwrap();
        for _ in 0..2 {
            assert!(matches!(
                service.read_page(provider.as_ref(), &url, 1000, true).await,
                Err(SearchError::RateLimited { .. })
            ));
        }
        let (cached, from_cache) = service.search(provider.as_ref(), &request).await.unwrap();
        assert!(from_cache);
        assert_eq!(cached.cost_units, Some(0));
        assert!(matches!(
            service
                .search(
                    provider.as_ref(),
                    &SearchRequest {
                        query: "another query".into(),
                        ..request
                    },
                )
                .await,
            Err(SearchError::RateLimited { .. })
        ));
        let status = service.status(&UiPreferences::default(), true).await;
        assert_eq!(status.error_kind, None);
        assert_eq!(status.quota.unwrap().used, 5);
        assert_eq!(provider.searches.load(Ordering::SeqCst), 1);
        assert_eq!(provider.extracts.load(Ordering::SeqCst), 1);
        assert_eq!(provider.usage_reads.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn usage_cooldown_keeps_the_snapshot_and_blocks_verification_but_not_search() {
        let id = registry::tavily_provider();
        let provider = Arc::new(LimitedProvider {
            usage_error: Some(SearchError::RateLimited {
                retry_after_s: Some(90),
            }),
            ..LimitedProvider::new(id.clone())
        });
        let keys = Arc::new(registry::MemoryKeyStore(Mutex::new(Some(
            "fixture-key".into(),
        ))));
        let service = WebSearchService::with_provider_and_keys(provider.clone(), keys.clone());
        let preferences = UiPreferences::default();
        let previous = service
            .refresh_quota(&LimitedProvider::new(id.clone()), &id, false)
            .await
            .unwrap();
        for _ in 0..2 {
            let status = service.status(&preferences, true).await;
            assert_eq!(status.error_kind.as_deref(), Some("rate_limited"));
            assert_eq!(status.quota, previous);
        }
        assert_eq!(
            service
                .save_key(&preferences, Some("different-fixture-key".into()))
                .await
                .unwrap_err(),
            "rate_limited"
        );
        assert_eq!(keys.read().unwrap().as_deref(), Some("fixture-key"));
        assert!(service
            .search(
                provider.as_ref(),
                &SearchRequest {
                    query: "usage-independent".into(),
                    ..Default::default()
                }
            )
            .await
            .is_ok());
        assert_eq!(
            service
                .quota_after_turn(provider.as_ref(), &id, true)
                .await
                .unwrap()
                .used,
            6
        );
        assert_eq!(provider.usage_reads.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn verification_reuses_the_usage_snapshot_and_automatic_refresh_is_throttled() {
        let id = registry::tavily_provider();
        let provider = Arc::new(LimitedProvider::new(id.clone()));
        let keys = Arc::new(registry::MemoryKeyStore::default());
        let service = WebSearchService::with_provider_and_keys(provider.clone(), keys);
        let saved = service
            .save_key(&UiPreferences::default(), Some("fixture-key".into()))
            .await
            .unwrap();
        assert_eq!(saved.quota.unwrap().used, 5);
        assert_eq!(
            service
                .quota_after_turn(provider.as_ref(), &id, true)
                .await
                .unwrap()
                .used,
            5
        );
        assert_eq!(provider.usage_reads.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn direct_engine_rate_limits_leave_other_engines_available_for_the_next_lookup() {
        let provider = LimitedProvider {
            search_error: Some(SearchError::RateLimited {
                retry_after_s: Some(60),
            }),
            ..LimitedProvider::new(registry::default_provider())
        };
        let service = WebSearchService::default();
        let request = SearchRequest {
            query: "retry".into(),
            ..Default::default()
        };
        for _ in 0..2 {
            assert!(matches!(
                service.search(&provider, &request).await,
                Err(SearchError::RateLimited { .. })
            ));
        }
        assert_eq!(provider.searches.load(Ordering::SeqCst), 2);
    }
}
