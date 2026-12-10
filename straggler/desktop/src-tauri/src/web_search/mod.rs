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
use provider::SearchProvider;
use serde::Serialize;
use std::sync::{Arc, Mutex};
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
    pub fn charge(&self, provider: &ProviderId, units: u32) -> Result<()> {
        self.budget
            .lock()
            .map_err(|e| e.to_string())?
            .charge(provider, units);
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
                Ok(provider) => match self.refresh_quota(provider.as_ref(), &tavily).await {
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
        if let Some(key) = &key {
            if key.is_empty() || key.len() > 4096 || key.chars().any(char::is_whitespace) {
                return Err("Enter a valid web search API key.".into());
            }
            if !self
                .budget
                .lock()
                .map_err(|e| e.to_string())?
                .allow_quota_read(id)
            {
                return Err("rate_limited".into());
            }
            self.provider_override
                .clone()
                .map(Ok)
                .unwrap_or_else(|| registry::create(id, Some(key.clone())))?
                .verify()
                .await
                .map_err(|error| {
                    if let SearchError::RateLimited { retry_after_s } = &error {
                        if let Ok(mut budget) = self.budget.lock() {
                            budget.rate_limited(id.clone(), *retry_after_s);
                        }
                    }
                    error.kind().to_owned()
                })?;
        }
        let store = self.keys(id);
        tokio::task::spawn_blocking(move || store.write(key.as_deref()))
            .await
            .map_err(|_| "The system keychain task failed.")??;
        self.budget.lock().map_err(|e| e.to_string())?.clear(id);
        // No quota request here: verification just used the quota endpoint.
        Ok(self.status(preferences, false).await)
    }
    pub async fn search(
        &self,
        provider: &dyn SearchProvider,
        request: &SearchRequest,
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
        if let Some(response) = self
            .budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .cached(&id, &request)
        {
            return Ok((response, true));
        }
        if let Some(seconds) = self
            .budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .retry_after(&id)
        {
            return Err(SearchError::RateLimited {
                retry_after_s: Some(seconds),
            });
        }
        let response = match provider.search(&request).await {
            Ok(response) => response,
            Err(SearchError::RateLimited { retry_after_s }) => {
                // Direct search tracks cooldowns by engine so one engine cannot pause its alternatives.
                if id != registry::default_provider() {
                    self.budget
                        .lock()
                        .map_err(|_| SearchError::ProviderUnavailable)?
                        .rate_limited(id, retry_after_s);
                }
                return Err(SearchError::RateLimited { retry_after_s });
            }
            Err(error) => return Err(error),
        };
        // A Direct search with no sources should be retried after an engine recovers.
        if response.attempts.is_empty() || !response.hits.is_empty() {
            self.budget
                .lock()
                .map_err(|_| SearchError::ProviderUnavailable)?
                .remember(&request, response.clone());
        }
        Ok((response, false))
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
            return provider.fetch(url).await;
        }
        match fetch_local::fetch(url, budget).await {
            Ok(page) => Ok(page),
            Err(error @ SearchError::InvalidRequest(_)) => Err(error),
            Err(_) if allow_extract && provider.capabilities().fetch => provider.fetch(url).await,
            Err(error) => Err(error),
        }
    }

    pub async fn refresh_quota(
        &self,
        provider: &dyn SearchProvider,
        id: &ProviderId,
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
            if !budget.allow_quota_read(id) {
                return Ok(budget.quota(id));
            }
        }
        let quota = provider.quota().await?;
        self.budget
            .lock()
            .map_err(|_| SearchError::ProviderUnavailable)?
            .set_quota(id.clone(), quota.clone());
        Ok(quota)
    }
}

pub mod turn;

#[cfg(test)]
mod service_tests {
    use super::*;
    use providers::mock::MockProvider;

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
    struct LimitedProvider(ProviderId, std::sync::atomic::AtomicUsize);
    #[async_trait::async_trait]
    impl SearchProvider for LimitedProvider {
        fn id(&self) -> ProviderId {
            self.0.clone()
        }
        fn capabilities(&self) -> Capabilities {
            Capabilities::default()
        }
        async fn search(
            &self,
            _: &SearchRequest,
        ) -> std::result::Result<SearchResponse, SearchError> {
            self.1.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            Err(SearchError::RateLimited {
                retry_after_s: Some(60),
            })
        }
        async fn verify(&self) -> std::result::Result<(), SearchError> {
            Ok(())
        }
    }
    #[tokio::test]
    async fn retry_after_prevents_another_remote_request() {
        let provider = LimitedProvider(
            registry::tavily_provider(),
            std::sync::atomic::AtomicUsize::new(0),
        );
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
        assert_eq!(provider.1.load(std::sync::atomic::Ordering::SeqCst), 1);
    }
    #[tokio::test]
    async fn direct_engine_rate_limits_leave_other_engines_available_for_the_next_lookup() {
        let provider = LimitedProvider(
            registry::default_provider(),
            std::sync::atomic::AtomicUsize::new(0),
        );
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
        assert_eq!(provider.1.load(std::sync::atomic::Ordering::SeqCst), 2);
    }
}
