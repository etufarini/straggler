use crate::Result;
use keyring_core::{api::CredentialStoreApi, Entry, Error};

#[cfg(all(target_os = "macos", not(feature = "app-store")))]
use apple_native_keyring_store::keychain::Store as SystemStore;
#[cfg(all(target_os = "macos", feature = "app-store"))]
use apple_native_keyring_store::protected::Store as SystemStore;
#[cfg(target_os = "linux")]
use zbus_secret_service_keyring_store::Store as SystemStore;

#[derive(Debug, PartialEq, Eq)]
pub enum CredentialStatus {
    Missing,
    Saved,
    #[cfg(target_os = "linux")]
    Locked,
}

impl From<bool> for CredentialStatus {
    fn from(saved: bool) -> Self {
        if saved {
            Self::Saved
        } else {
            Self::Missing
        }
    }
}

pub(crate) fn status_details(status: Result<CredentialStatus>) -> (bool, Option<String>) {
    match status {
        Ok(CredentialStatus::Missing) => (false, None),
        Ok(CredentialStatus::Saved) => (true, None),
        #[cfg(target_os = "linux")]
        Ok(CredentialStatus::Locked) => (true, Some("The system keychain is locked.".into())),
        Err(error) => (false, Some(error)),
    }
}

pub(crate) fn read_password(entry: &Entry, error_message: &str) -> Result<Option<String>> {
    match entry.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(Error::NoEntry) => Ok(None),
        Err(_) => Err(error_message.into()),
    }
}

pub(crate) fn write_password(
    entry: &Entry,
    value: Option<&str>,
    error_message: &str,
) -> Result<()> {
    let result = match value {
        Some(value) => entry.set_password(value),
        None => entry.delete_credential(),
    };
    match result {
        Ok(()) => Ok(()),
        Err(Error::NoEntry) if value.is_none() => Ok(()),
        Err(_) => Err(error_message.into()),
    }
}

fn service_identifier() -> Result<String> {
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
        .map_err(|_| "The application identifier is unavailable.")?;
    config["identifier"]
        .as_str()
        .filter(|identifier| !identifier.is_empty())
        .map(str::to_owned)
        .ok_or_else(|| "The application identifier is unavailable.".into())
}

pub fn entry(account: &str) -> Result<Entry> {
    let identifier = service_identifier()?;
    SystemStore::new()
        .and_then(|store| store.build(&identifier, account, None))
        .map_err(|_| {
            "The system keychain is unavailable or locked. Unlock it and try again.".into()
        })
}

pub(crate) fn status(account: &str) -> Result<CredentialStatus> {
    if account.is_empty() {
        return Err("The keychain account is unavailable.".into());
    }
    let identifier = service_identifier()?;
    platform_status(&identifier, account)
}

#[cfg(target_os = "linux")]
fn platform_status(service: &str, account: &str) -> Result<CredentialStatus> {
    use std::{collections::HashMap, time::Duration};
    use zbus::{blocking::connection::Builder, zvariant::OwnedObjectPath};

    const UNAVAILABLE: &str = "The system keychain could not check for a saved credential.";
    let connection = Builder::session()
        .and_then(|builder| builder.method_timeout(Duration::from_secs(5)).build())
        .map_err(|_| UNAVAILABLE)?;
    // Match the existing store's attributes. Its normal lookup unlocks matching items.
    let attributes = HashMap::from([("service", service), ("username", account)]);
    let response = connection
        .call_method(
            Some("org.freedesktop.secrets"),
            "/org/freedesktop/secrets",
            Some("org.freedesktop.Secret.Service"),
            "SearchItems",
            &attributes,
        )
        .map_err(|_| UNAVAILABLE)?;
    let (unlocked, locked): (Vec<OwnedObjectPath>, Vec<OwnedObjectPath>) =
        response.body().deserialize().map_err(|_| UNAVAILABLE)?;
    match (unlocked.len(), locked.len()) {
        (0, 0) => Ok(CredentialStatus::Missing),
        (1, 0) => Ok(CredentialStatus::Saved),
        (0, 1) => Ok(CredentialStatus::Locked),
        _ => Err("Multiple matching credentials were found in the system keychain.".into()),
    }
}

#[cfg(target_os = "macos")]
fn platform_status(service: &str, account: &str) -> Result<CredentialStatus> {
    // Both stores return attributes only. The protected store can also encounter
    // items whose policy explicitly requires user interaction.
    #[cfg(not(feature = "app-store"))]
    let attributes = std::collections::HashMap::from([("service", service), ("user", account)]);
    #[cfg(feature = "app-store")]
    let attributes = std::collections::HashMap::from([
        ("service", service),
        ("account", account),
        ("show-authentication-ui", "false"),
    ]);
    let matches = SystemStore::new()
        .and_then(|store| store.search(&attributes))
        .map_err(|_| "The system keychain could not check for a saved credential.")?;
    match matches.len() {
        0 => Ok(CredentialStatus::Missing),
        1 => Ok(CredentialStatus::Saved),
        _ => Err("Multiple matching credentials were found in the system keychain.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use keyring_core::mock;

    #[test]
    fn missing_passwords_and_repeated_deletion_are_successful() {
        let store = mock::Store::new().unwrap();
        let entry = store.build("straggler-test", "account", None).unwrap();
        assert_eq!(read_password(&entry, "Read failed").unwrap(), None);
        write_password(&entry, None, "Delete failed").unwrap();
        write_password(&entry, Some("secret"), "Write failed").unwrap();
        assert_eq!(
            read_password(&entry, "Read failed").unwrap().as_deref(),
            Some("secret")
        );
        write_password(&entry, None, "Delete failed").unwrap();
        write_password(&entry, None, "Delete failed").unwrap();
        assert_eq!(read_password(&entry, "Read failed").unwrap(), None);
    }

    #[test]
    fn failures_preserve_passwords_and_report_only_the_service_message() {
        let store = mock::Store::new().unwrap();
        let entry = store.build("straggler-test", "account", None).unwrap();
        entry.set_password("previous secret").unwrap();
        let credential = entry.as_any().downcast_ref::<mock::Cred>().unwrap();
        credential.set_error(Error::Invalid("private detail".into(), "secret".into()));
        assert_eq!(
            read_password(&entry, "Read failed").unwrap_err(),
            "Read failed"
        );
        // A missing credential is benign only when reading or deleting, never when saving.
        credential.set_error(Error::NoEntry);
        assert_eq!(
            write_password(&entry, Some("replacement"), "Write failed").unwrap_err(),
            "Write failed"
        );
        credential.set_error(Error::Invalid("private detail".into(), "secret".into()));
        assert_eq!(
            write_password(&entry, None, "Delete failed").unwrap_err(),
            "Delete failed"
        );
        assert_eq!(entry.get_password().unwrap(), "previous secret");
    }

    #[cfg(all(target_os = "macos", not(feature = "app-store")))]
    #[test]
    #[ignore = "requires an unlocked macOS login keychain and writes a disposable credential"]
    fn live_login_keychain_round_trip() {
        struct DeleteOnDrop(Entry);
        impl Drop for DeleteOnDrop {
            fn drop(&mut self) {
                let _ = write_password(&self.0, None, "Could not remove the test credential");
            }
        }

        let account = format!("straggler-validation-{}", uuid::Uuid::new_v4());
        let value = uuid::Uuid::new_v4().to_string();
        assert_eq!(status(&account).unwrap(), CredentialStatus::Missing);
        let cleanup = DeleteOnDrop(entry(&account).unwrap());
        write_password(
            &cleanup.0,
            Some(&value),
            "Could not save the test credential",
        )
        .unwrap();
        assert_eq!(status(&account).unwrap(), CredentialStatus::Saved);
        let reopened = entry(&account).unwrap();
        let saved = read_password(&reopened, "Could not read the test credential").unwrap();
        assert!(saved.as_deref() == Some(value.as_str()));
        write_password(&reopened, None, "Could not remove the test credential").unwrap();
        assert_eq!(status(&account).unwrap(), CredentialStatus::Missing);
    }
}
