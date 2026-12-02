use crate::{credentials, credentials::CredentialStatus, Result};

pub trait TokenStore: Send + Sync {
    /// Check whether a credential is saved without reading it or asking for authentication.
    fn status(&self) -> Result<CredentialStatus>;
    fn read(&self) -> Result<Option<String>>;
    fn write(&self, token: Option<&str>) -> Result<()>;
}

pub struct SystemTokenStore;

const TOKEN_ACCOUNT: &str = "huggingface-token";

impl TokenStore for SystemTokenStore {
    fn status(&self) -> Result<CredentialStatus> {
        credentials::status(TOKEN_ACCOUNT)
    }

    fn read(&self) -> Result<Option<String>> {
        credentials::read_password(
            &credentials::entry(TOKEN_ACCOUNT)?,
            "The system keychain could not read the Hugging Face token.",
        )
    }

    fn write(&self, token: Option<&str>) -> Result<()> {
        if let Some(token) = token {
            validate_token(token)?;
        }
        credentials::write_password(
            &credentials::entry(TOKEN_ACCOUNT)?,
            token,
            "The system keychain did not confirm the token update. Unlock it and try again.",
        )
    }
}

pub fn validate_token(token: &str) -> Result<()> {
    if !token.starts_with("hf_")
        || token.len() > 4096
        || token.len() < 4
        || !token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("Enter a Hugging Face access token beginning with hf_.".into());
    }
    Ok(())
}

#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
#[derive(Default)]
pub struct MemoryTokenStore(std::sync::Mutex<Option<String>>);

#[cfg(any(test, all(feature = "native-tests", debug_assertions)))]
impl TokenStore for MemoryTokenStore {
    fn status(&self) -> Result<CredentialStatus> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.is_some().into())
    }

    fn read(&self) -> Result<Option<String>> {
        Ok(self.0.lock().map_err(|e| e.to_string())?.clone())
    }
    fn write(&self, token: Option<&str>) -> Result<()> {
        if let Some(token) = token {
            validate_token(token)?;
        }
        *self.0.lock().map_err(|e| e.to_string())? = token.map(str::to_owned);
        Ok(())
    }
}
