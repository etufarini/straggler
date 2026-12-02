use crate::{
    credentials, credentials::CredentialStatus, huggingface::credentials::TokenStore, Result,
};
use std::sync::Arc;

struct CloudTokenStore {
    account: String,
}
impl TokenStore for CloudTokenStore {
    fn status(&self) -> Result<CredentialStatus> {
        credentials::status(&self.account)
    }

    fn read(&self) -> Result<Option<String>> {
        credentials::read_password(
            &credentials::entry(&self.account)?,
            "The system keychain could not read the cloud key.",
        )
    }
    fn write(&self, key: Option<&str>) -> Result<()> {
        credentials::write_password(
            &credentials::entry(&self.account)?,
            key,
            "The system keychain did not confirm the cloud key update.",
        )
    }
}

pub trait CloudKeys: Send + Sync {
    fn store(&self, id: &str) -> Arc<dyn TokenStore>;
}

pub struct SystemCloudKeys;
impl CloudKeys for SystemCloudKeys {
    fn store(&self, id: &str) -> Arc<dyn TokenStore> {
        Arc::new(CloudTokenStore {
            account: format!("straggler.cloud.{id}"),
        })
    }
}

#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
#[derive(Default)]
pub struct MemoryCloudKeys(
    std::sync::Mutex<
        std::collections::HashMap<String, Arc<crate::web_search::registry::MemoryKeyStore>>,
    >,
);
#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
impl CloudKeys for MemoryCloudKeys {
    fn store(&self, id: &str) -> Arc<dyn TokenStore> {
        self.0.lock().unwrap().entry(id.into()).or_default().clone()
    }
}
