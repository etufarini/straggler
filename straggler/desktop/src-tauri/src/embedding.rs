//! A second, independently supervised llama-server. Optional startup is requested only by an explicit chat launch.
mod vectors;
use crate::{files::write_atomic, server::refresh_child, Result, Runtime, Server};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    net::TcpListener,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use uuid::Uuid;
pub(crate) use vectors::{Chunk, Hit, Prepared, Scope};

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    #[serde(default, rename = "startWithChat")]
    start_with_chat: bool,
    enhanced: bool,
    model: String,
    device: String,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            start_with_chat: false,
            enhanced: false,
            model: String::new(),
            device: "CPU".into(),
        }
    }
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Status,
    Configure { settings: Settings },
    Start,
    Stop,
    Clear { group: Group },
}
#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Group {
    Chats,
    Projects,
    Bots,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    settings: Settings,
    phase: String,
    error: Option<String>,
    indexing: bool,
    last_fallback: bool,
    sizes: std::collections::HashMap<Group, u64>,
}

pub(crate) struct Service {
    pub(super) server: Arc<Mutex<Server>>,
    path: PathBuf,
    state: Mutex<State>,
    control: tokio::sync::Mutex<()>,
    cache: Arc<vectors::Cache>,
}
struct State {
    settings: Settings,
    session: Option<Session>,
    error: Option<String>,
}
#[derive(Clone)]
pub(crate) struct Session {
    client: reqwest::Client,
    server: Arc<Mutex<Server>>,
    run: Uuid,
    port: u16,
    last_fallback: Arc<std::sync::atomic::AtomicBool>,
    started: std::time::Instant,
    key: String,
    prefixes: Prefixes,
    pub(crate) profile: String,
    cache: Arc<vectors::Cache>,
    cancel: tokio_util::sync::CancellationToken,
}
impl Service {
    pub fn new(data: PathBuf) -> Self {
        let path = data.join("file-search.json");
        let saved = match fs::symlink_metadata(&path) {
            Ok(m) if m.is_file() && m.len() < 65536 => fs::read(&path)
                .ok()
                .and_then(|b| serde_json::from_slice(&b).ok()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(Settings::default()),
            _ => None,
        };
        Self {
            path,
            server: Arc::new(Mutex::new(Server::idle(Default::default()))),
            control: Default::default(),
            cache: Arc::new(vectors::Cache::new(data)),
            state: Mutex::new(State {
                session: None,
                error: saved
                    .is_none()
                    .then(|| "Cannot read file search settings. Save them again.".into()),
                settings: saved.unwrap_or_default(),
            }),
        }
    }
    fn state(&self) -> Result<std::sync::MutexGuard<'_, State>> {
        self.state.lock().map_err(|e| e.to_string())
    }
    pub(crate) fn requested(&self, mode: Option<bool>) -> bool {
        mode.unwrap_or_else(|| self.state().is_ok_and(|s| s.settings.enhanced))
    }
    pub(crate) fn session(&self, override_mode: Option<bool>) -> Option<Session> {
        let state = self.state().ok()?;
        if !override_mode.unwrap_or(state.settings.enhanced) {
            return None;
        }
        let mut server = self.server.lock().ok()?;
        refresh_child(&mut server).ok()?;
        state
            .session
            .clone()
            .filter(|s| s.run == server.run && server.phase == "ready")
    }
    pub(crate) fn forget(&self, scope: Scope) -> Result<()> {
        self.cache.forget(scope)
    }
    pub(crate) fn cancel(&self) {
        if let Ok(mut state) = self.state() {
            if let Some(s) = state.session.take() {
                s.cancel.cancel()
            }
        }
    }
}

impl Runtime {
    pub async fn file_search(&self, action: Action) -> Result<Status> {
        let svc = &self.embedding;
        let _control = svc.control.lock().await;
        let settings = svc.state()?.settings.clone();
        let checking = matches!(action, Action::Status);
        match action {
            Action::Stop => {
                svc.cancel();
                Self::stop_owned(&svc.server)?;
                svc.state()?.error = None;
            }
            Action::Configure { settings } => {
                let mut server = svc.server.lock().map_err(|e| e.to_string())?;
                refresh_child(&mut server)?;
                if server.child.is_some() {
                    return Err("Stop the embedding model before changing settings.".into());
                }
                drop(server);
                if settings.device.len() > 256
                    || settings.model.len() > 16384
                    || settings.device.is_empty()
                    || (settings.enhanced && settings.model.is_empty())
                {
                    return Err("Choose an embedding model and device.".into());
                }
                write_atomic(
                    &svc.path,
                    &serde_json::to_vec(&settings).map_err(|e| e.to_string())?,
                )?;
                let mut state = svc.state()?;
                state.settings = settings;
                state.error = None;
            }
            Action::Clear { group } => svc.cache.clear(group)?,
            Action::Start => {
                let config = self.inspect()?;
                if !config
                    .models
                    .iter()
                    .any(|m| m.path == settings.model && !m.missing_shard && !m.engram)
                {
                    return Err("Choose an available embedding GGUF in File search.".into());
                }
                let port = TcpListener::bind(("127.0.0.1", 0))
                    .and_then(|l| l.local_addr())
                    .map_err(|e| e.to_string())?
                    .port();
                if config.settings.port == port.to_string() {
                    return Err("Port reserved for chat. Retry Start.".into());
                }
                let launch = self.native.embedding_launch(
                    &crate::workspace::configuration_paths(&config),
                    &settings.model,
                    &settings.device,
                    port,
                )?;
                let path = Path::new(&settings.model);
                let name = crate::configuration::models::embedding_name(path)?;
                let prefixes = Prefixes::detect(&name)
                    .or_else(|| Prefixes::detect(path.file_stem()?.to_str()?))
                    .unwrap_or_default();
                let profile = profile(&launch.0, path, prefixes)?;
                let mut private = config.settings;
                private.port = port.to_string();
                private.model = settings.model.clone();
                let key = Uuid::new_v4().to_string();
                crate::platform::require_available_port(port)?;
                self.spawn_owned(&svc.server, private, launch, None, true, Some(&key))?;
                let run = svc.server.lock().map_err(|e| e.to_string())?.run;
                svc.cancel();
                let mut state = svc.state()?;
                state.error = None;
                state.session = Some(Session {
                    client: self.client.clone(),
                    server: svc.server.clone(),
                    run,
                    port,
                    last_fallback: Default::default(),
                    started: std::time::Instant::now(),
                    key,
                    prefixes,
                    profile,
                    cache: svc.cache.clone(),
                    cancel: Default::default(),
                });
            }
            Action::Status => {}
        }
        let (phase, error) = {
            let mut server = svc.server.lock().map_err(|e| e.to_string())?;
            refresh_child(&mut server)?;
            (server.phase.clone(), server.error.clone())
        };
        let mut phase = phase;
        if phase == "loading" && checking {
            let session = svc.state()?.session.clone();
            if let Some(session) = session {
                if session.started.elapsed() > Duration::from_secs(120) {
                    svc.cancel();
                    Self::stop_owned(&svc.server)?;
                    svc.state()?.error=Some("The embedding server did not become ready within two minutes. Check the backend and model.".into());
                    phase = "stopped".into();
                } else if session.owns_port()? {
                    match session.embed(&["Search readiness"]).await {
                        Ok(_) => {
                            phase = "ready".into();
                            svc.server.lock().map_err(|e| e.to_string())?.phase = phase.clone();
                        }
                        Err(e) if e == "Model loading." => {}
                        Err(e) => {
                            svc.cancel();
                            Self::stop_owned(&svc.server)?;
                            svc.state()?.error = Some(e);
                            phase = "stopped".into();
                        }
                    }
                }
            }
        }
        let (sizes, storage_error) = match svc.cache.sizes() {
            Ok(sizes) => (sizes, None),
            Err(e) => (Default::default(), Some(e)),
        };
        let state = svc.state()?;
        Ok(Status {
            settings: state.settings.clone(),
            phase,
            error: error
                .or_else(|| state.error.clone())
                .or(storage_error)
                .or_else(|| svc.cache.error()),
            sizes,
            indexing: svc.cache.busy(),
            last_fallback: state
                .session
                .as_ref()
                .is_some_and(|s| s.last_fallback.load(std::sync::atomic::Ordering::Relaxed)),
        })
    }
}

#[derive(Default, Clone, Copy)]
struct Prefixes {
    query: &'static str,
    document: &'static str,
}
impl Prefixes {
    fn detect(name: &str) -> Option<Self> {
        let name = name.to_ascii_lowercase().replace(['_', ' '], "-");
        let (query, document) = if name.contains("e5-") && !name.contains("instruct") {
            ("query: ", "passage: ")
        } else if name.contains("nomic-embed-text") {
            ("search_query: ", "search_document: ")
        } else if name.contains("qwen3-embedding") {
            (
                "Instruct: Retrieve relevant passages that answer the question\nQuery: ",
                "",
            )
        } else if name.contains("bge-") && name.contains("-en") {
            (
                "Represent this sentence for searching relevant passages: ",
                "",
            )
        } else {
            return None;
        };
        Some(Self { query, document })
    }
}
#[cfg(test)]
#[test]
fn retrieval_prefixes_are_family_specific() {
    assert_eq!(
        Prefixes::detect("multilingual E5 small").unwrap().document,
        "passage: "
    );
    assert_eq!(
        Prefixes::detect("nomic-embed-text-v1").unwrap().query,
        "search_query: "
    );
    assert!(Prefixes::detect("Qwen3-Embedding")
        .unwrap()
        .query
        .ends_with("Query: "));
    assert!(Prefixes::detect("bge-small-en")
        .unwrap()
        .document
        .is_empty());
    assert!(Prefixes::detect("bge-m3").is_none());
    assert!(Prefixes::detect("other").is_none());
}

fn profile(backend: &Path, model: &Path, prefixes: Prefixes) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    let mut hash = Sha256::new();
    hash.update(b"embedding-v2");
    hash.update(prefixes.document);
    hash.update(prefixes.query);
    for path in [backend, model] {
        let m = fs::metadata(path).map_err(|e| e.to_string())?;
        hash.update(path.as_os_str().as_encoded_bytes());
        for n in [
            m.dev(),
            m.ino(),
            m.len(),
            m.ctime() as u64,
            m.ctime_nsec() as u64,
        ] {
            hash.update(n.to_le_bytes())
        }
    }
    Ok(format!("{:x}", hash.finalize()))
}

impl Session {
    pub(crate) fn record_fallback(&self, value: bool) {
        self.last_fallback
            .store(value, std::sync::atomic::Ordering::Relaxed)
    }

    fn owns_port(&self) -> Result<bool> {
        let mut server = self.server.lock().map_err(|e| e.to_string())?;
        refresh_child(&mut server)?;
        if server.run != self.run || self.cancel.is_cancelled() {
            return Ok(false);
        }
        let port = crate::platform::inspect_port(self.port)?;
        Ok(server
            .child
            .as_ref()
            .is_some_and(|child| port.listeners.len() == 1 && port.listeners[0].pid == child.id()))
    }
    async fn embed(&self, input: &[&str]) -> Result<Vec<Vec<f32>>> {
        if !self.owns_port()? {
            return Err("Embedding listener unavailable or unverified.".into());
        }
        let request = self
            .client
            .post(format!("http://127.0.0.1:{}/v1/embeddings", self.port))
            .bearer_auth(&self.key)
            .timeout(Duration::from_secs(8))
            .json(&serde_json::json!({"input":input,"encoding_format":"float"}));
        let mut response = tokio::select! { _=self.cancel.cancelled()=>return Err("Embedding stopped.".into()),r=request.send()=>r.map_err(|_|"Embedding request failed.")?};
        if response.status().as_u16() == 503 {
            return Err("Model loading.".into());
        }
        if !response.status().is_success() {
            return Err(format!(
                "Embedding request returned HTTP {}. Check the model and backend.",
                response.status().as_u16()
            ));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| "Incomplete embedding response.")?
        {
            if bytes.len() + chunk.len() > 2_000_000 {
                return Err("Embedding response too large.".into());
            }
            bytes.extend(chunk);
        }
        decode(&bytes, input.len())
    }
}
fn decode(bytes: &[u8], count: usize) -> Result<Vec<Vec<f32>>> {
    #[derive(Deserialize)]
    struct Response {
        data: Vec<Row>,
    }
    #[derive(Deserialize)]
    struct Row {
        index: usize,
        embedding: Vec<f32>,
    }
    let invalid = "Expected one pooled vector per input. Choose an embedding model.";
    let mut rows = serde_json::from_slice::<Response>(bytes)
        .map_err(|_| invalid)?
        .data;
    if count == 0 || rows.len() != count {
        return Err(invalid.into());
    }
    rows.sort_by_key(|r| r.index);
    let size = rows[0].embedding.len();
    rows.into_iter()
        .enumerate()
        .map(|(i, r)| {
            let norm = r.embedding.iter().map(|x| x * x).sum::<f32>().sqrt();
            if i != r.index
                || !(2..=16384).contains(&size)
                || r.embedding.len() != size
                || !norm.is_finite()
                || norm == 0.0
            {
                return Err(invalid.into());
            }
            Ok(r.embedding.into_iter().map(|x| x / norm).collect())
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pooled_vectors_are_ordered_normalized_and_checked() {
        let rows = decode(
            br#"{"data":[{"index":1,"embedding":[0,1]},{"index":0,"embedding":[3,4]}]}"#,
            2,
        )
        .unwrap();
        assert_eq!(rows, vec![vec![0.6, 0.8], vec![0., 1.]]);
        for invalid in [
            r#"[]"#,
            r#"[{"index":1,"embedding":[1,2]}]"#,
            r#"[{"index":0,"embedding":[0,0]}]"#,
            r#"[{"index":0,"embedding":[[1,2]]}]"#,
        ] {
            assert!(decode(format!(r#"{{"data":{invalid}}}"#).as_bytes(), 1).is_err());
        }
    }
}
