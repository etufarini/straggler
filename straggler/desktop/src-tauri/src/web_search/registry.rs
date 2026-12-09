use super::{
    provider::SearchProvider,
    providers::{direct, tavily},
    types::*,
};
use crate::{
    credentials, credentials::CredentialStatus, huggingface::credentials::TokenStore, Result,
};
use std::sync::Arc;

pub fn providers() -> Vec<ProviderInfo> {
    vec![direct::info(), tavily::info()]
}
pub fn create(id: &ProviderId, key: Option<String>) -> Result<Arc<dyn SearchProvider>> {
    if *id == direct::info().id {
        return Ok(Arc::new(direct::Direct::new()?));
    }
    if *id == tavily_provider() {
        return Ok(Arc::new(tavily::Tavily::new(key.ok_or("not_configured")?)?));
    }
    Err("The selected web search service is unavailable.".into())
}
pub fn default_provider() -> ProviderId {
    direct::info().id
}

pub fn tavily_provider() -> ProviderId {
    tavily::info().id
}

pub struct SearchKeyStore {
    account: String,
}
impl SearchKeyStore {
    pub fn new(id: &ProviderId) -> Self {
        Self {
            account: format!("straggler.web_search.{}", id.0),
        }
    }
}
impl TokenStore for SearchKeyStore {
    fn status(&self) -> Result<CredentialStatus> {
        credentials::status(&self.account)
    }

    fn read(&self) -> Result<Option<String>> {
        credentials::read_password(
            &credentials::entry(&self.account)?,
            "The system keychain could not read the web search key.",
        )
    }
    fn write(&self, key: Option<&str>) -> Result<()> {
        credentials::write_password(
            &credentials::entry(&self.account)?,
            key,
            "The system keychain did not confirm the web search key update.",
        )
    }
}

#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
#[derive(Default)]
pub struct MemoryKeyStore(pub std::sync::Mutex<Option<String>>);
#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
impl TokenStore for MemoryKeyStore {
    fn status(&self) -> Result<CredentialStatus> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.is_some().into())
    }

    fn read(&self) -> Result<Option<String>> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.clone())
    }
    fn write(&self, key: Option<&str>) -> Result<()> {
        *self.0.lock().map_err(|e| e.to_string())? = key.map(str::to_owned);
        Ok(())
    }
}
