pub mod attachments;
pub mod backend_release;
pub mod bundled_backend;
mod chat;
pub mod cloud;
pub mod configuration;
pub mod conversation_import;
pub mod credentials;
pub mod diagnostics;
pub mod embedding;
pub mod external_links;
pub mod file_tools;
pub mod files;
pub mod generation;
pub mod history;
pub mod huggingface;
pub mod image_attachments;
pub mod model;
pub mod model_access;
pub mod platform;
pub mod preferences;
pub mod project_search;
pub mod projects;
mod server;
pub mod stream;
pub mod system_prompts;
pub mod temporary;
pub mod tokens;
pub mod web_search;
pub mod workspace;
pub use workspace::{Configuration, Listener, Settings};

use history::History;
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    fs::{File, OpenOptions},
    os::{fd::AsRawFd, unix::fs::OpenOptionsExt},
    path::PathBuf,
    process::Child,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub last_launch: Option<configuration::last_launch::Summary>,
    pub last_launch_warning: Option<String>,
    pub run_id: Uuid,
    pub phase: String,
    pub model: Option<String>,
    pub url: Option<String>,
    pub logs: Vec<String>,
    pub error: Option<String>,
    pub running_settings: Option<Settings>,
    pub issue: Option<diagnostics::ServerIssue>,
    #[cfg(target_os = "linux")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) memory_protection: Option<platform::memory::Protection>,
}

struct Server {
    last: configuration::last_launch::LastLaunch,
    child: Option<Child>,
    #[cfg(target_os = "linux")]
    memory_scope: Option<platform::memory::Scope>,
    #[cfg(target_os = "linux")]
    memory_protection: Option<platform::memory::Protection>,
    settings: Option<Settings>,
    run: Uuid,
    phase: String,
    model: Option<String>,
    url: Option<String>,
    logs: VecDeque<String>,
    error: Option<String>,
    diagnostics: diagnostics::Diagnostics,
    temporary: bool,
    jinja: bool,
    prompt_count: Option<tokens::PromptCount>,
}

pub struct Runtime {
    bots: file_tools::bots::Store,
    pub web_search: web_search::WebSearchService,
    pub cloud: cloud::CloudService,
    pub hugging_face: huggingface::HuggingFace,
    native: configuration::native::NativeConfiguration,
    embedding: embedding::Service,
    server: Arc<Mutex<Server>>,
    client: reqwest::Client,
    backend_releases: backend_release::ReleaseLookup,
    active: Mutex<Generation>,
    model_details: Mutex<Option<model::ServerDetails>>,
    pub history: History,
    file_tools: Mutex<file_tools::Grants>,
    pub bash_confirm: std::sync::OnceLock<file_tools::Confirm>,
    pub projects: projects::Projects,
    attachment_index: Mutex<project_search::AttachmentIndex>,
    pub preferences: preferences::Preferences,
    pub system_prompts: system_prompts::SystemPrompts,
    workspace: Mutex<workspace::Workspace>,
    temporary: Mutex<Option<temporary::TemporaryChat>>,
    _instance: File,
}

#[derive(Default)]
struct Generation {
    current: Option<(Uuid, CancellationToken)>,
    cancelled: Option<Uuid>,
    conversation_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatRequest {
    pub request_id: Uuid,
    #[serde(default)]
    pub conversation_id: Option<Uuid>,
    #[serde(default)]
    pub temporary_id: Option<Uuid>,
    #[serde(default, alias = "web_search")]
    pub web_search: bool,
    #[serde(default)]
    pub web_search_query: Option<String>,
    #[serde(default)]
    pub web_search_provider: Option<web_search::types::ProviderId>,
    #[serde(default)]
    pub file_tools: Option<file_tools::Access>,
    #[serde(default)]
    pub cloud: Option<cloud::Selection>,
    #[serde(default)]
    pub max_output_tokens: Option<u32>,
    pub messages: Vec<ChatMessage>,
    #[serde(default)]
    pub image_ids: Vec<Uuid>,
    #[serde(default)]
    pub options: ChatOptions,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatOptions {
    pub reasoning: Option<String>,
    pub effort: Option<String>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_content: Option<String>,
}

impl Runtime {
    #[cfg(all(feature = "native-tests", debug_assertions))]
    pub fn test_data_dir(&self) -> PathBuf {
        self.native.store.environment.data.join("desktop")
    }

    pub fn new(
        environment: configuration::environment::Environment,
        data: PathBuf,
    ) -> Result<Self> {
        let hugging_face = huggingface::HuggingFace::new(&data.join("huggingface"))?;
        #[cfg(all(feature = "native-tests", debug_assertions))]
        let hugging_face = match environment.value("STRAGGLER_TEST_HF_ENDPOINT") {
            Some(endpoint) => huggingface::HuggingFace::with_hub(
                &data.join("huggingface"),
                huggingface::api::HubClient::loopback_fixture(
                    Arc::new(huggingface::credentials::MemoryTokenStore::default()),
                    &endpoint,
                )?,
            )?,
            None => hugging_face,
        };
        #[cfg(not(all(feature = "native-tests", debug_assertions)))]
        let web_search = web_search::WebSearchService::default();
        #[cfg(all(feature = "native-tests", debug_assertions))]
        let web_search = web_search::WebSearchService::with_provider_and_keys(
            Arc::new(web_search::providers::mock::MockProvider::default()),
            Arc::new(web_search::registry::MemoryKeyStore::default()),
        );
        #[cfg(not(all(feature = "native-tests", debug_assertions)))]
        let cloud = cloud::CloudService::new(data.clone())?;
        #[cfg(all(feature = "native-tests", debug_assertions))]
        let cloud = cloud::CloudService::loopback_fixture(
            data.clone(),
            environment
                .value("STRAGGLER_TEST_CLOUD_ENDPOINT")
                .as_deref(),
        )?;
        let native = configuration::native::NativeConfiguration::new(environment)?;
        let history = History::new(data.join("conversations"))?;
        let instance = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .mode(0o600)
            .open(data.join("session.lock"))
            .map_err(|e| e.to_string())?;
        // Keep the inode and descriptor for the whole application lifetime.
        if unsafe { libc::flock(instance.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
            return Err("Another Straggler desktop session is already open.".into());
        }
        let last = configuration::last_launch::LastLaunch::load(&native.store);
        let projects = projects::Projects::new(data.join("projects"), &history)?;
        let bots = file_tools::bots::Store::new(data.join("bots"));
        Ok(Self {
            bots,
            backend_releases: backend_release::ReleaseLookup::new()?,
            web_search,
            cloud,
            hugging_face,
            native,
            history,
            file_tools: Mutex::default(),
            bash_confirm: Default::default(),
            projects,
            attachment_index: Mutex::default(),
            preferences: preferences::Preferences::new(data.clone()),
            system_prompts: system_prompts::SystemPrompts::new(data.clone()),
            _instance: instance,
            workspace: Mutex::new(workspace::Workspace::default()),
            temporary: Mutex::new(None),
            embedding: embedding::Service::new(data.clone()),
            server: Arc::new(Mutex::new(Server::idle(last))),
            active: Mutex::new(Generation::default()),
            model_details: Mutex::new(None),
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(5))
                .build()
                .map_err(|e| e.to_string())?,
        })
    }
}

impl Runtime {
    pub fn shutdown(&self) -> Result<()> {
        // Paused .part files and their pinned identities survive the process exit.
        let downloads = self.hugging_face.downloads.pause_all();
        self.embedding.cancel();
        self.native.cancel_discovery()?;
        self.stop()
            .and(Self::stop_owned(&self.embedding.server))
            .and(downloads)
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        let _ = self.shutdown();
    }
}

impl Server {
    fn idle(last: configuration::last_launch::LastLaunch) -> Self {
        Server {
            last,
            child: None,
            #[cfg(target_os = "linux")]
            memory_scope: None,
            #[cfg(target_os = "linux")]
            memory_protection: None,
            settings: None,
            run: Uuid::new_v4(),
            phase: "stopped".into(),
            model: None,
            url: None,
            logs: VecDeque::new(),
            error: None,
            diagnostics: diagnostics::Diagnostics::default(),
            temporary: false,
            jinja: false,
            prompt_count: None,
        }
    }
}
