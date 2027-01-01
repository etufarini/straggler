use super::*;
use crate::{configuration::environment::Environment, ChatMessage, ChatRequest, Runtime};
use std::os::unix::process::CommandExt;
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::atomic::{AtomicBool, Ordering},
    thread,
};

struct HttpFixture {
    base: String,
    reply: Arc<Mutex<(u16, String, String)>>,
    requests: Arc<Mutex<Vec<(String, Value)>>>,
    stop: Arc<AtomicBool>,
    worker: Option<thread::JoinHandle<()>>,
}
use serde_json::{json, Value};
impl HttpFixture {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let reply: Arc<Mutex<(u16, String, String)>> = Arc::new(Mutex::new((200, "".into(), r#"{"data":[{"id":"example","context_length":8192,"architecture":{"input_modalities":["text","image"]},"supported_parameters":["tools","reasoning","max_tokens"],"max_context_length":4096,"capabilities":{"vision":false,"function_calling":true}}]}"#.into())));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let (response, record, done) = (reply.clone(), requests.clone(), stop.clone());
        let worker = thread::spawn(move || {
            while !done.load(Ordering::Relaxed) {
                let Ok((mut socket, _)) = listener.accept() else {
                    thread::sleep(Duration::from_millis(2));
                    continue;
                };
                // Accepted sockets can inherit nonblocking mode on macOS.
                socket.set_nonblocking(false).unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut bytes = Vec::new();
                let mut buffer = [0; 4096];
                let (head_end, length) = loop {
                    let count = socket
                        .read(&mut buffer)
                        .expect("Cannot read fixture request");
                    if count == 0 {
                        break (bytes.len(), 0);
                    }
                    bytes.extend_from_slice(&buffer[..count]);
                    if let Some(end) = bytes.windows(4).position(|part| part == b"\r\n\r\n") {
                        let header = String::from_utf8_lossy(&bytes[..end]);
                        let length = header
                            .lines()
                            .find_map(|line| {
                                line.to_lowercase()
                                    .strip_prefix("content-length:")
                                    .and_then(|value| value.trim().parse::<usize>().ok())
                            })
                            .unwrap_or(0);
                        break (end + 4, length);
                    }
                };
                while bytes.len() < head_end + length {
                    let count = socket
                        .read(&mut buffer)
                        .expect("Cannot read fixture request");
                    if count == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&buffer[..count]);
                }
                let path = String::from_utf8_lossy(&bytes)
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .to_owned();
                let body = serde_json::from_slice(&bytes[head_end..]).unwrap_or(Value::Null);
                record.lock().unwrap().push((path, body.clone())); // Never retain Authorization headers.
                let (status, headers, mut response_body) = response.lock().unwrap().clone();
                if headers.contains("X-Fixture-Tools")
                    && body["messages"]
                        .as_array()
                        .and_then(|messages| messages.last())
                        .is_some_and(|last| last["role"] != "tool")
                {
                    response_body = "data: {\"choices\":[{\"delta\":{\"reasoning_content\":\"Tool reasoning\",\"tool_calls\":[{\"index\":0,\"id\":\"call1\",\"function\":{\"name\":\"web_search\",\"arguments\":\"{\\\"query\\\":\\\"test evidence\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n".into();
                }
                if headers.contains("X-Fixture-File-Tools")
                    && body["tools"].is_array()
                    && body["messages"]
                        .as_array()
                        .and_then(|messages| messages.last())
                        .is_some_and(|last| last["role"] != "tool")
                {
                    let calls = json!({"choices":[{"delta":{"tool_calls":[
                        {"index":0,"id":"read","function":{"name":"read_file","arguments":r#"{"path":"fixture.txt"}"#}},
                        {"index":1,"id":"run","function":{"name":"bash","arguments":json!({
                            "command":"echo 42"
                        }).to_string()}}
                    ]},"finish_reason":"tool_calls"}]});
                    response_body = format!("data: {calls}\n\ndata: {{\"usage\":{{\"prompt_tokens\":100,\"completion_tokens\":50}}}}\n\ndata: [DONE]\n\n");
                }
                if headers.contains("X-Fixture-Provider-Tools")
                    && body["tools"].is_array()
                    && body["messages"]
                        .as_array()
                        .and_then(|messages| messages.last())
                        .is_some_and(|last| last["role"] != "tool")
                {
                    let mut delta = json!({"tool_calls":[{"index":0,"id":"ReadCall1","type":"function",
                        "function":{"name":"read_file","arguments":r#"{"path":"fixture.txt"}"#}}]});
                    response_body.clear();
                    match body["model"].as_str().unwrap() {
                        "deepseek-flash" => delta["reasoning_content"] = json!("Tool reasoning"),
                        "deepseek/deepseek-v4-pro" => {
                            let first = json!({"choices":[{"delta":{"reasoning_details":[
                                {"type":"reasoning.text","index":0,"id":"thought","text":"Read "}
                            ]}}]});
                            response_body = format!("data: {first}\n\n");
                            delta["reasoning_details"] = json!([
                                {"type":"reasoning.text","index":0,"text":"the file","signature":"fixture-signature"},
                                {"type":"reasoning.encrypted","index":1,"id":"opaque","data":"fixture-opaque-data"}
                            ]);
                        }
                        "mistral-large-latest" => {
                            delta["tool_calls"][0]["function"]["arguments"] =
                                json!({"path":"fixture.txt"});
                        }
                        _ => panic!("Unexpected provider fixture model"),
                    }
                    let event = json!({"choices":[{"delta":delta,"finish_reason":"tool_calls"}]});
                    response_body.push_str(&format!("data: {event}\n\ndata: [DONE]\n\n"));
                }
                let body = response_body;
                let wire = format!("HTTP/1.1 {status} fixture\r\nContent-Length: {}\r\nConnection: close\r\n{headers}\r\n{body}", body.len() + if headers.contains("X-Fixture-Hold") {1024} else {0});
                let _ = socket.write_all(wire.as_bytes());
                if headers.contains("X-Fixture-Hold") {
                    while !done.load(Ordering::Relaxed) {
                        thread::sleep(Duration::from_millis(2));
                    }
                }
            }
        });
        Self {
            base,
            reply,
            requests,
            stop,
            worker: Some(worker),
        }
    }
    fn respond(&self, status: u16, headers: &str, body: &str) {
        *self.reply.lock().unwrap() = (status, headers.into(), body.into());
    }
    fn count(&self) -> usize {
        self.requests.lock().unwrap().len()
    }
}
impl Drop for HttpFixture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        self.worker.take().unwrap().join().unwrap();
    }
}
fn service(root: &std::path::Path, fixture: &HttpFixture) -> CloudService {
    CloudService::loopback_fixture(root.into(), Some(&fixture.base)).unwrap()
}
async fn configured(service: &CloudService, id: &str) -> Selection {
    configured_model(service, id, "example").await
}

async fn configured_model(service: &CloudService, id: &str, model: &str) -> Selection {
    service
        .save_key(id, Some(Uuid::new_v4().to_string()))
        .await
        .unwrap();
    service.show_models(id, vec![model.into()]).unwrap();
    Selection {
        provider_id: id.into(),
        model_id: model.into(),
    }
}

#[derive(Default)]
struct BlockingCloudKeys {
    keys: credentials::MemoryCloudKeys,
    fail_status: Arc<AtomicBool>,
    fail_reads: Arc<AtomicBool>,
    fail_writes: Arc<AtomicBool>,
}

struct BlockingTokenStore {
    store: Arc<dyn crate::huggingface::credentials::TokenStore>,
    fail_status: Arc<AtomicBool>,
    fail_reads: Arc<AtomicBool>,
    fail_writes: Arc<AtomicBool>,
}

fn run_keychain_runtime() {
    // The Linux blocking keychain API drives its own runtime, even during reads.
    tokio::runtime::Builder::new_current_thread()
        .build()
        .unwrap()
        .block_on(async {});
}

impl CloudKeys for BlockingCloudKeys {
    fn store(&self, id: &str) -> Arc<dyn crate::huggingface::credentials::TokenStore> {
        Arc::new(BlockingTokenStore {
            store: self.keys.store(id),
            fail_status: self.fail_status.clone(),
            fail_reads: self.fail_reads.clone(),
            fail_writes: self.fail_writes.clone(),
        })
    }
}

impl crate::huggingface::credentials::TokenStore for BlockingTokenStore {
    fn status(&self) -> Result<crate::credentials::CredentialStatus> {
        run_keychain_runtime();
        if self.fail_status.load(Ordering::Relaxed) {
            return Err("Fixture keychain status failed.".into());
        }
        self.store.status()
    }

    fn read(&self) -> Result<Option<String>> {
        run_keychain_runtime();
        if self.fail_reads.load(Ordering::Relaxed) {
            return Err("Fixture keychain read failed.".into());
        }
        self.store.read()
    }

    fn write(&self, key: Option<&str>) -> Result<()> {
        run_keychain_runtime();
        if self.fail_writes.load(Ordering::Relaxed) {
            return Err("Fixture keychain write failed.".into());
        }
        self.store.write(key)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn cloud_key_lifecycle_isolates_blocking_keychain_and_reports_storage_errors() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let mut service = service(root.path(), &fixture);
    let keys = Arc::new(BlockingCloudKeys::default());
    service.keys = keys.clone();

    let status = service
        .save_key("deepseek", Some("first-key".into()))
        .await
        .unwrap();
    assert_eq!(
        status.generation_parameters,
        crate::generation::provider_parameters()
    );
    assert!(status.providers[0].saved);
    assert!(!status.providers[1].saved);
    assert_eq!(status.providers[0].provider.models[0].id, "example");
    assert!(service.refresh("deepseek").await.unwrap().providers[0].saved);

    keys.fail_writes.store(true, Ordering::Relaxed);
    assert_eq!(
        service
            .save_key("deepseek", Some("replacement-key".into()))
            .await
            .err()
            .unwrap(),
        "Fixture keychain write failed."
    );
    assert_eq!(
        service.save_key("deepseek", None).await.err().unwrap(),
        "Fixture keychain write failed."
    );
    assert_eq!(
        keys.keys.store("deepseek").read().unwrap().as_deref(),
        Some("first-key")
    );
    keys.fail_writes.store(false, Ordering::Relaxed);

    keys.fail_reads.store(true, Ordering::Relaxed);
    let status = service
        .save_key("deepseek", Some("replacement-key".into()))
        .await
        .unwrap();
    assert!(status.providers[0].saved);
    assert!(status.providers[0].key_error.is_none());
    keys.fail_status.store(true, Ordering::Relaxed);
    let status = service.status_async().await.unwrap();
    assert!(!status.providers[0].saved);
    assert_eq!(
        status.providers[0].key_error.as_deref(),
        Some("Fixture keychain status failed.")
    );
    assert_eq!(
        service.refresh("deepseek").await.err().unwrap(),
        "Fixture keychain read failed."
    );
    keys.fail_status.store(false, Ordering::Relaxed);
    keys.fail_reads.store(false, Ordering::Relaxed);

    let count = fixture.count();
    assert!(!service.save_key("deepseek", None).await.unwrap().providers[0].saved);
    assert!(!service.save_key("deepseek", None).await.unwrap().providers[0].saved);
    assert!(service
        .refresh("deepseek")
        .await
        .err()
        .unwrap()
        .contains("API key"));
    assert_eq!(fixture.count(), count);
}

#[tokio::test]
async fn cloud_generation_reads_blocking_keychain_without_a_nested_runtime() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let mut runtime = runtime(root.path(), &fixture);
    let keys = Arc::new(BlockingCloudKeys::default());
    runtime.cloud.keys = keys.clone();
    runtime
        .cloud
        .save_key("deepseek", Some("fixture-key".into()))
        .await
        .unwrap();
    let runtime = Arc::new(runtime);
    let selection = Selection {
        provider_id: "deepseek".into(),
        model_id: "example".into(),
    };
    let worker = runtime.clone();
    let selected = selection.clone();
    tokio::task::spawn_blocking(move || {
        worker
            .cloud
            .show_models("deepseek", vec!["example".into()])?;
        worker.choose_cloud_model(selected)
    })
    .await
    .unwrap()
    .unwrap();
    let mut preferences = runtime.preferences.read().unwrap();
    preferences
        .cloud_notice_seen
        .insert("deepseek".into(), "https://api.deepseek.com".into());
    runtime.preferences.save(&preferences).unwrap();
    fixture.respond(200, "Content-Type: text/event-stream\r\n", "data: {\"choices\":[{\"delta\":{\"content\":\"Answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n");
    let mut text = String::new();
    assert_eq!(
        runtime
            .generate(request(selection.clone()), |delta| {
                text.push_str(&delta.content);
                Ok(())
            })
            .await
            .unwrap(),
        "complete"
    );
    assert_eq!(text, "Answer");
    keys.fail_reads.store(true, Ordering::Relaxed);
    let count = fixture.count();
    assert_eq!(
        runtime
            .generate(request(selection), |_| Ok(()))
            .await
            .unwrap_err(),
        "Fixture keychain read failed."
    );
    assert_eq!(fixture.count(), count);
}

#[test]
fn deepseek_catalog_prefers_advertised_context_and_limits_fallback_to_documented_models() {
    let models = models::parse(
        ProviderKind::DeepSeek,
        json!({"data":[
            {"id":"deepseek-flash","context_window":32768,"effort":{"supported_levels":["high","max","high",false]}},
            {"id":"deepseek-v4-pro","context_window":0},
            {"id":"deepseek-v4-flash-vision-exp","context_window":"invalid"},
            {"id":"deepseek-flash-preview",
                "api_capabilities":{"anthropic_messages":{"tool_update":"addition-only"}}}
        ]}),
    )
    .unwrap();
    assert_eq!(models[0].details.context_size, Some(32_768));
    assert_eq!(models[0].details.reasoning_default, Some(true));
    assert_eq!(models[0].details.reasoning_toggle_supported, Some(true));
    assert_eq!(models[0].details.effort_levels, ["high", "max"]);
    assert_eq!(models[1].details.context_size, Some(1_048_576));
    assert_eq!(models[2].details.context_size, Some(1_048_576));
    assert_eq!(models[2].details.tools_supported, Some(true));
    assert_eq!(models[3].details.context_size, None);
    assert_eq!(models[3].details.tools_supported, None);
    assert_eq!(models[3].details.reasoning_default, None);
}

#[test]
fn cloud_reasoning_catalog_distinguishes_defaults_mandatory_and_legacy_entries() {
    let models = models::parse(
        ProviderKind::OpenRouter,
        json!({"data":[
            {"id":"required","reasoning":{"mandatory":true,"default_enabled":false,"supported_efforts":["xhigh","none","xhigh",{}]}},
            {"id":"optional","reasoning":{"mandatory":false,"default_effort":"none","supported_efforts":null}},
            {"id":"toggle-only","reasoning":{"default_enabled":true}},
            {"id":"legacy","supported_parameters":["reasoning"]}
        ]}),
    ).unwrap();
    assert_eq!(models[0].details.reasoning_required, Some(true));
    assert_eq!(models[0].details.reasoning_default, Some(true));
    assert_eq!(models[0].details.reasoning_toggle_supported, Some(false));
    assert_eq!(models[0].details.effort_levels, ["xhigh"]);
    assert_eq!(models[1].details.reasoning_default, Some(false));
    assert_eq!(models[1].details.reasoning_toggle_supported, Some(true));
    assert!(models[1]
        .details
        .effort_levels
        .iter()
        .any(|effort| effort == "minimal"));
    assert_eq!(models[2].details.reasoning_default, Some(true));
    assert!(models[2].details.effort_levels.is_empty());
    assert_eq!(models[3].details.reasoning_default, None);
    assert_eq!(models[3].details.effort_levels, ["low", "medium", "high"]);

    let models = models::parse(
        ProviderKind::Mistral,
        json!({"data":[
            {"id":"mistral-large-4-0"}, {"id":"mistral-medium-3-5"},
            {"id":"other","reasoning_effort_levels":["low","high"]}
        ]}),
    )
    .unwrap();
    assert_eq!(models[0].details.reasoning_required, Some(true));
    assert_eq!(models[1].details.reasoning_default, Some(false));
    assert_eq!(models[2].details.reasoning_required, None);
    assert_eq!(models[2].details.reasoning_default, None);
}

#[tokio::test]
async fn mistral_off_only_catalog_accepts_saved_off_options() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let runtime = runtime(root.path(), &fixture);
    fixture.respond(
        200,
        "",
        r#"{"data":[{"id":"off-only","supported_parameters":["reasoning_effort"],"reasoning_effort_levels":["none"]}]}"#,
    );
    let selection = configured_model(&runtime.cloud, "mistral", "off-only").await;
    runtime.choose_cloud_model(selection.clone()).unwrap();
    let destination = runtime.cloud.destination(&selection).await.unwrap();
    assert_eq!(
        destination.active.model.details.reasoning_toggle_supported,
        Some(false)
    );

    for (reasoning, effort) in [("off", "auto"), ("auto", "none")] {
        let mut body = json!({});
        requests::reasoning(&mut body, &destination, reasoning, effort).unwrap();
        assert_eq!(body, json!({"reasoning_effort":"none"}));
    }
}

#[tokio::test]
async fn old_deepseek_catalog_can_be_used_without_refresh_or_rewriting_storage() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let service = service(root.path(), &fixture);
    fixture.respond(
        200,
        "",
        r#"{"data":[{"id":"deepseek-v4-pro","object":"model","owned_by":"deepseek"}]}"#,
    );
    let selection = configured_model(&service, "deepseek", "deepseek-v4-pro").await;
    service
        .update(|providers| {
            let deepseek = providers.iter_mut().find(|p| p.id == "deepseek").unwrap();
            deepseek.models[0].details = models::unknown_details();
            Ok(())
        })
        .unwrap();
    let old_cache = fs::read(&service.path).unwrap();
    let before = fixture.count();
    let status = service.status().unwrap();
    let listed = &status.providers[0].provider.models[0].details;
    assert_eq!(listed.context_size, Some(1_048_576));
    assert_eq!(listed.tools_supported, Some(true));
    let chosen = service.choose(&selection).unwrap().model.details;
    assert_eq!(chosen.context_size, Some(1_048_576));
    assert_eq!(chosen.tools_supported, Some(true));
    assert_eq!(chosen.reasoning_default, Some(true));
    assert_eq!(fixture.count(), before);
    assert_eq!(fs::read(&service.path).unwrap(), old_cache);
}

#[tokio::test]
async fn model_metadata_round_trip_key_rejection_and_corrupt_file_are_transactional() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let service = service(root.path(), &fixture);
    assert_eq!(service.status().unwrap().providers.len(), 3);
    assert_eq!(fixture.count(), 0);
    for id in ["deepseek", "openrouter", "mistral"] {
        let selection = configured(&service, id).await;
        let model = service.choose(&selection).unwrap().model;
        match id {
            "deepseek" => {
                assert!(model.details.context_size.is_none());
                assert!(model.details.tools_supported.is_none());
            }
            "openrouter" => {
                assert_eq!(model.details.context_size, Some(8192));
                assert_eq!(model.details.vision_supported, Some(true));
            }
            _ => {
                assert_eq!(model.details.context_size, Some(4096));
                assert_eq!(model.details.vision_supported, Some(false));
                assert_eq!(model.details.tools_supported, Some(true));
            }
        }
    }
    let previous = service.keys.store("deepseek").read().unwrap();
    fixture.respond(401, "", "ignored upstream error");
    let error = service
        .save_key("deepseek", Some(Uuid::new_v4().to_string()))
        .await
        .err()
        .unwrap();
    assert!(error.contains("previous key was kept"));
    assert!(service.keys.store("deepseek").read().unwrap() == previous);
    let saved = fs::read_to_string(&service.path).unwrap();
    assert!(!saved.contains(previous.as_ref().unwrap()));
    assert_eq!(service.read().unwrap()[0].shown, vec!["example"]);
    fs::write(&service.path, "unreadable JSON").unwrap();
    let status = service.status().unwrap();
    assert!(status.error.is_some());
    assert_eq!(
        status.generation_parameters,
        crate::generation::provider_parameters()
    );
    assert!(service
        .add_custom("Example".into(), "https://example.org/v1".into())
        .is_err());
    assert_eq!(
        fs::read_to_string(&service.path).unwrap(),
        "unreadable JSON"
    );
}

#[tokio::test]
async fn urls_redirects_status_errors_and_retry_after_never_echo_upstream_data() {
    for value in [
        "http://example.org",
        "https://user:password@example.org",
        "https://example.org/?key=value",
        "file:///tmp/a",
        "https://example.org/#key",
    ] {
        assert!(validate_base_url(value).is_err());
    }
    for value in [
        "https://example.org/v1",
        "http://127.0.0.1:1234/v1",
        "http://[::1]:1234",
    ] {
        assert!(validate_base_url(value).is_ok());
    }
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let service = service(root.path(), &fixture);
    for (status, expected) in [
        (401, "API key"),
        (402, "credit"),
        (500, "temporarily unavailable"),
        (302, "302"),
    ] {
        fixture.respond(
            status,
            "Location: http://127.0.0.1:1/other\r\n",
            "PRIVATE-UPSTREAM-DATA",
        );
        let error = service
            .save_key("deepseek", Some(Uuid::new_v4().to_string()))
            .await
            .err()
            .unwrap();
        assert!(error.contains(expected));
        assert!(!error.contains("PRIVATE-UPSTREAM"));
    }
    assert_eq!(fixture.count(), 4);
    let date = httpdate::fmt_http_date(std::time::SystemTime::now() + Duration::from_secs(60));
    for (id, retry) in [("deepseek", "60".to_owned()), ("mistral", date)] {
        fixture.respond(429, &format!("Retry-After: {retry}\r\n"), "ignored");
        assert!(service
            .save_key(id, Some(Uuid::new_v4().to_string()))
            .await
            .err()
            .unwrap()
            .contains("Try again in a moment"));
        let count = fixture.count();
        assert!(service
            .save_key(id, Some(Uuid::new_v4().to_string()))
            .await
            .is_err());
        assert_eq!(fixture.count(), count);
    }
    let endpoint = fixture.base.clone();
    drop(fixture);
    let offline =
        CloudService::loopback_fixture(root.path().join("offline"), Some(&endpoint)).unwrap();
    assert!(offline
        .save_key("deepseek", Some(Uuid::new_v4().to_string()))
        .await
        .err()
        .unwrap()
        .contains("connection"));
}

fn runtime(root: &std::path::Path, fixture: &HttpFixture) -> Runtime {
    let environment = Environment::from_variables(
        std::collections::BTreeMap::from([("HOME".into(), root.as_os_str().to_owned())]),
        None,
    )
    .unwrap();
    let mut runtime = Runtime::new(environment, root.join("data")).unwrap();
    runtime.cloud = service(&root.join("data"), fixture);
    runtime
}
fn request(selection: Selection) -> ChatRequest {
    ChatRequest {
        max_output_tokens: None,
        request_id: Uuid::new_v4(),
        conversation_id: None,
        temporary_id: None,
        web_search: false,
        web_search_query: None,
        web_search_provider: None,
        file_tools: None,
        cloud: Some(selection),
        image_ids: vec![],
        options: Default::default(),
        messages: vec![ChatMessage {
            role: "user".into(),
            content: "A question".into(),
            reasoning_content: None,
        }],
    }
}

fn file_tool_chat(runtime: &Runtime) -> crate::history::Conversation {
    let conversation = serde_json::from_value(json!({
        "id":Uuid::new_v4(),"title":"Synthetic chat","createdAt":1,"updatedAt":1,"messages":[]
    }))
    .unwrap();
    runtime.history.create(&conversation).unwrap();
    conversation
}

#[tokio::test]
async fn cloud_linked_files_require_per_provider_consent_and_preserve_the_recipients() {
    use crate::file_tools::{Access, FileSettings};
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    fixture.respond(200, "", r#"{"data":[{"id":"example","context_length":65536,"max_context_length":131072,"supported_parameters":["tools","parallel_tool_calls"],"capabilities":{"function_calling":true}}]}"#);
    let runtime = runtime(root.path(), &fixture);
    let openrouter = configured(&runtime.cloud, "openrouter").await;
    let mistral = configured(&runtime.cloud, "mistral").await;
    let chat = file_tool_chat(&runtime);
    let folder = root.path().join("workspace");
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("fixture.txt"), "Synthetic private contents").unwrap();
    let grant = runtime
        .connect_file_tools(chat.id, &folder)
        .unwrap()
        .grant_id;
    runtime
        .set_file_tool_preferences(
            chat.id,
            Some(grant),
            FileSettings {
                read: true,
                edit: None,
                bash: Some(Default::default()),
            },
        )
        .unwrap();
    runtime.history.mark_local_files(chat.id).unwrap();

    fixture.respond(200, "Content-Type: text/event-stream\r\nX-Fixture-File-Tools: true\r\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"Answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n");
    for (selection, tools) in [(openrouter, true), (mistral, false)] {
        let provider = selection.provider_id.clone();
        let details = runtime
            .choose_cloud_model(selection.clone())
            .unwrap()
            .active
            .unwrap();
        let mut prefs = runtime.preferences.read().unwrap();
        prefs
            .cloud_notice_seen
            .insert(provider.clone(), details.base_url.clone());
        runtime.preferences.save(&prefs).unwrap();
        let turn = || {
            let mut turn = request(selection.clone());
            turn.conversation_id = Some(chat.id);
            turn.file_tools = tools.then(|| Access::new(grant, None, Some(Default::default())));
            turn
        };
        let before = fixture.count();
        assert!(runtime
            .generate(turn(), |_| Ok(()))
            .await
            .unwrap_err()
            .contains("linked-file notice"));
        assert_eq!(fixture.count(), before);
        assert!(!runtime
            .history
            .read_one(chat.id)
            .unwrap()
            .local_file_providers
            .contains(&provider));
        prefs
            .cloud_file_notice_seen
            .insert(provider.clone(), details.base_url);
        runtime.preferences.save(&prefs).unwrap();
        let mut recipients = Vec::new();
        assert_eq!(
            runtime
                .generate(turn(), |delta| {
                    if let Some(value) = delta.local_file_providers {
                        recipients = value;
                    }
                    Ok(())
                })
                .await
                .unwrap(),
            "complete"
        );
        assert!(recipients.contains(&provider));
        let records = fixture.requests.lock().unwrap();
        if tools {
            assert_eq!(records.len(), before + 2);
            let body = &records.last().unwrap().1;
            assert_eq!(body["parallel_tool_calls"], true);
            let messages = body["messages"].as_array().unwrap();
            let read = messages
                .iter()
                .find(|msg| msg["tool_call_id"] == "read")
                .unwrap();
            assert!(read["content"]
                .as_str()
                .unwrap()
                .contains("Synthetic private contents"));
            let run = messages
                .iter()
                .find(|msg| msg["tool_call_id"] == "run")
                .unwrap();
            assert!(run["content"].as_str().unwrap().contains("Run Bash is off"));
            assert!(!body["tools"].to_string().contains("\"bash\""));
        } else {
            assert_eq!(records.len(), before + 1);
        }
    }

    // Saving a renderer snapshot from before the send cannot erase native recipients.
    runtime.history.save(&chat).unwrap();
    let saved = runtime.history.read_one(chat.id).unwrap();
    assert!(saved.local_files);
    assert_eq!(saved.local_file_providers, ["openrouter", "mistral"]);
    let exported = json!({
        "format":"mir.cpp/conversation","version":1,"conversation":{
            "localFiles":true,"localFileProviders":saved.local_file_providers,
            "messages":[{"role":"user","content":"Synthetic prompt"}]
        }
    });
    let imported = crate::conversation_import::parse(&exported.to_string()).unwrap();
    assert_eq!(imported.local_files, Some(true));
    assert_eq!(imported.local_file_providers, ["openrouter", "mistral"]);
}

#[tokio::test]
async fn advertised_cloud_models_round_trip_linked_file_calls() {
    use crate::file_tools::{Access, FileSettings};

    for (provider, model, metadata) in [
        (
            "deepseek",
            "deepseek-flash",
            json!({"object":"model","owned_by":"deepseek"}),
        ),
        (
            "openrouter",
            "deepseek/deepseek-v4-pro",
            json!({"context_length":1048576,"supported_parameters":["tools","reasoning"]}),
        ),
        (
            "mistral",
            "mistral-large-latest",
            json!({"max_context_length":262144,"capabilities":{"function_calling":true}}),
        ),
    ] {
        let root = tempfile::tempdir().unwrap();
        let fixture = HttpFixture::new();
        let runtime = runtime(root.path(), &fixture);
        let mut entry = metadata;
        entry["id"] = json!(model);
        let models = json!({"data":[entry]}).to_string();
        if provider == "deepseek" {
            // A live positive value takes precedence until the active catalog is refreshed.
            fixture.respond(
                200,
                "",
                &json!({"data":[{"id":model,"context_window":32768}]}).to_string(),
            );
        } else {
            fixture.respond(200, "", &models);
        }
        let selection = configured_model(&runtime.cloud, provider, model).await;
        let mut active = runtime
            .choose_cloud_model(selection.clone())
            .unwrap()
            .active
            .unwrap();
        if provider == "deepseek" {
            assert_eq!(active.model.details.context_size, Some(32_768));
            fixture.respond(200, "", &models);
            active = runtime
                .cloud
                .refresh(provider)
                .await
                .unwrap()
                .active
                .unwrap();
            assert_eq!(active.model.details.context_size, Some(1_048_576));
        }
        assert!(active.model.details.context_size.unwrap() >= 65_536);
        assert_eq!(active.model.details.tools_supported, Some(true));

        let chat = file_tool_chat(&runtime);
        let folder = root.path().join("workspace");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("fixture.txt"), "Synthetic tool result").unwrap();
        let grant = runtime
            .connect_file_tools(chat.id, &folder)
            .unwrap()
            .grant_id;
        runtime
            .set_file_tool_preferences(
                chat.id,
                Some(grant),
                FileSettings {
                    read: true,
                    edit: None,
                    bash: None,
                },
            )
            .unwrap();
        let mut prefs = runtime.preferences.read().unwrap();
        prefs
            .cloud_notice_seen
            .insert(provider.into(), active.base_url.clone());
        runtime.preferences.save(&prefs).unwrap();
        let turn = || {
            let mut turn = request(selection.clone());
            turn.conversation_id = Some(chat.id);
            turn.file_tools = Some(Access::new(grant, None, None));
            turn.messages.insert(
                0,
                ChatMessage {
                    role: "assistant".into(),
                    content: "Earlier answer".into(),
                    reasoning_content: Some("Earlier reasoning".into()),
                },
            );
            turn
        };
        let before = fixture.count();
        assert!(runtime
            .generate(turn(), |_| Ok(()))
            .await
            .unwrap_err()
            .contains("linked-file notice"));
        assert_eq!(fixture.count(), before);
        prefs
            .cloud_file_notice_seen
            .insert(provider.into(), active.base_url);
        runtime.preferences.save(&prefs).unwrap();
        let finish = if provider == "mistral" {
            "model_length"
        } else {
            "stop"
        };
        let reply = json!({"choices":[{"delta":{"content":"Answer"},"finish_reason":finish}]});
        fixture.respond(
            200,
            "Content-Type: text/event-stream\r\nX-Fixture-Provider-Tools: true\r\n",
            &format!("data: {reply}\n\ndata: [DONE]\n\n"),
        );
        let mut content = String::new();
        assert_eq!(
            runtime
                .generate(turn(), |delta| {
                    content.push_str(&delta.content);
                    Ok(())
                })
                .await
                .unwrap(),
            if provider == "mistral" {
                "length"
            } else {
                "complete"
            }
        );
        assert_eq!(content, "Answer");
        let records = fixture.requests.lock().unwrap();
        assert_eq!(records.len(), before + 2);
        let first = &records[before].1;
        assert!(first["tools"]
            .as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["function"]["name"] == "read_file"));
        let messages = records[before + 1].1["messages"].as_array().unwrap();
        let assistant = &messages[messages.len() - 2];
        let result = messages.last().unwrap();
        assert_eq!(assistant["tool_calls"][0]["id"], "ReadCall1");
        assert_eq!(result["tool_call_id"], "ReadCall1");
        assert!(result["content"]
            .as_str()
            .unwrap()
            .contains("Synthetic tool result"));
        match provider {
            "deepseek" => {
                assert_eq!(messages[0]["reasoning_content"], "Earlier reasoning");
                assert_eq!(assistant["reasoning_content"], "Tool reasoning");
            }
            "openrouter" => {
                assert_eq!(
                    assistant["reasoning_details"],
                    json!([
                        {"type":"reasoning.text","index":0,"id":"thought","text":"Read the file","signature":"fixture-signature"},
                        {"type":"reasoning.encrypted","index":1,"id":"opaque","data":"fixture-opaque-data"},
                    ])
                );
            }
            "mistral" => {
                assert_eq!(
                    assistant["tool_calls"][0]["function"]["arguments"],
                    r#"{"path":"fixture.txt"}"#
                );
                assert!(assistant.get("reasoning_details").is_none());
            }
            _ => unreachable!(),
        }
    }
}

#[tokio::test]
async fn cloud_models_with_missing_or_small_context_send_no_folder_tools() {
    use crate::file_tools::Access;
    for context in [None, Some(32768)] {
        let root = tempfile::tempdir().unwrap();
        let fixture = HttpFixture::new();
        let mut model = json!({"id":"example","supported_parameters":["tools"]});
        if let Some(context) = context {
            model["context_length"] = json!(context);
        }
        fixture.respond(200, "", &json!({"data":[model]}).to_string());
        let runtime = runtime(root.path(), &fixture);
        let selection = configured(&runtime.cloud, "openrouter").await;
        let active = runtime
            .choose_cloud_model(selection.clone())
            .unwrap()
            .active
            .unwrap();
        let chat = file_tool_chat(&runtime);
        let folder = root.path().join("workspace");
        std::fs::create_dir(&folder).unwrap();
        let grant = runtime
            .connect_file_tools(chat.id, &folder)
            .unwrap()
            .grant_id;
        let mut prefs = runtime.preferences.read().unwrap();
        prefs
            .cloud_notice_seen
            .insert("openrouter".into(), active.base_url);
        runtime.preferences.save(&prefs).unwrap();
        fixture.respond(200, "Content-Type: text/event-stream\r\n",
            "data: {\"choices\":[{\"delta\":{\"content\":\"Answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n");
        let mut turn = request(selection);
        turn.conversation_id = Some(chat.id);
        turn.file_tools = Some(Access::new(grant, None, None));
        assert_eq!(
            runtime.generate(turn, |_| Ok(())).await.unwrap(),
            "complete"
        );
        let records = fixture.requests.lock().unwrap();
        let body = &records.last().unwrap().1;
        assert!(body.get("tools").is_none());
        assert_eq!(body["messages"][0]["content"], "A question");
        let saved = runtime.history.read_one(chat.id).unwrap();
        assert!(!saved.local_files);
        assert!(saved.local_file_providers.is_empty());
    }
}
#[tokio::test]
async fn cloud_generation_requires_consent_but_no_local_server_or_temporary_slots() {
    for id in ["deepseek", "openrouter", "mistral"] {
        let root = tempfile::tempdir().unwrap();
        let fixture = HttpFixture::new();
        let runtime = runtime(root.path(), &fixture);
        let selection = configured(&runtime.cloud, id).await;
        let status = runtime.choose_cloud_model(selection.clone()).unwrap();
        assert!(status.active.unwrap().output_limit_supported);
        let count = fixture.count();
        assert!(runtime
            .generate(request(selection.clone()), |_| Ok(()))
            .await
            .unwrap_err()
            .contains("first-send notice"));
        assert_eq!(fixture.count(), count);
        let mut prefs = runtime.preferences.read().unwrap();
        prefs
            .cloud_notice_seen
            .insert(id.into(), runtime.cloud.active().unwrap().unwrap().base_url);
        runtime.preferences.save(&prefs).unwrap();
        let wire = "data: {\"choices\":[{\"delta\":{\"content\":\"Answer\",\"reasoning_content\":\"Reason\"},\"finish_reason\":\"stop\"}]}\n\ndata: {\"usage\":{\"total_tokens\":12,\"completion_tokens\":3,\"cost\":0.01}}\n\ndata: [DONE]\n\n";
        let wire = match id {
            "openrouter" => wire.replace("reasoning_content", "reasoning"),
            "mistral" => wire.replace("\"content\":\"Answer\",\"reasoning_content\":\"Reason\"", "\"content\":[{\"type\":\"thinking\",\"thinking\":[{\"type\":\"text\",\"text\":\"Reason\"}]},{\"type\":\"text\",\"text\":\"Answer\"}]"),
            _ => wire.into(),
        };
        fixture.respond(200, "Content-Type: text/event-stream\r\n", &wire);
        let count = fixture.count();
        let mut invalid = request(selection.clone());
        invalid.max_output_tokens = Some(0);
        assert!(runtime
            .generate(invalid, |_| Ok(()))
            .await
            .unwrap_err()
            .contains("positive"));
        assert_eq!(fixture.count(), count);
        let mut bounded = request(selection.clone());
        bounded.max_output_tokens = Some(17);
        let mut content = String::new();
        let mut reasoning = String::new();
        assert_eq!(
            runtime
                .generate(bounded, |delta| {
                    content.push_str(&delta.content);
                    reasoning.push_str(&delta.reasoning);
                    Ok(())
                })
                .await
                .unwrap(),
            "complete"
        );
        assert_eq!(content, "Answer");
        assert_eq!(reasoning, "Reason");
        let body = &fixture.requests.lock().unwrap().last().unwrap().1.clone();
        assert_eq!(body["max_tokens"], 17);
        for field in [
            "chat_template_kwargs",
            "id_slot",
            "cache_prompt",
            "timings_per_token",
        ] {
            assert!(body.get(field).is_none());
        }
        let temporary = Uuid::new_v4();
        runtime.begin_temporary(temporary).unwrap();
        let mut turn = request(selection);
        turn.temporary_id = Some(temporary);
        assert_eq!(
            runtime.generate(turn, |_| Ok(())).await.unwrap(),
            "complete"
        );
        runtime.finish_temporary(temporary, None, false).unwrap();
        assert_eq!(runtime.status().await.unwrap().phase, "stopped");
    }
}

#[tokio::test]
async fn openrouter_rejects_an_unsupported_explicit_output_limit_before_sending() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    fixture.respond(
        200,
        "Content-Type: application/json\r\n",
        r#"{"data":[{"id":"example","context_length":8192,"supported_parameters":["temperature"]}]}"#,
    );
    let runtime = runtime(root.path(), &fixture);
    let selection = configured(&runtime.cloud, "openrouter").await;
    let active = runtime
        .choose_cloud_model(selection.clone())
        .unwrap()
        .active
        .unwrap();
    assert!(!active.output_limit_supported);
    let mut preferences = runtime.preferences.read().unwrap();
    preferences
        .cloud_notice_seen
        .insert(selection.provider_id.clone(), active.base_url);
    runtime.preferences.save(&preferences).unwrap();

    let count = fixture.count();
    let mut bounded = request(selection.clone());
    bounded.max_output_tokens = Some(128);
    assert_eq!(
        runtime.generate(bounded, |_| Ok(())).await.unwrap_err(),
        "The selected cloud model does not support a response token limit."
    );
    assert_eq!(fixture.count(), count);

    fixture.respond(
        200,
        "Content-Type: text/event-stream\r\n",
        "data: [DONE]\n\n",
    );
    assert_eq!(
        runtime
            .generate(request(selection), |_| Ok(()))
            .await
            .unwrap(),
        "complete"
    );
    assert_eq!(fixture.count(), count + 1);
    assert!(fixture
        .requests
        .lock()
        .unwrap()
        .last()
        .unwrap()
        .1
        .get("max_tokens")
        .is_none());
}

#[test]
fn provider_reasoning_adapters_strip_local_fields_and_keep_deepseek_tool_history() {
    for (id, kind) in [
        ("deepseek", ProviderKind::DeepSeek),
        ("openrouter", ProviderKind::OpenRouter),
        ("mistral", ProviderKind::Mistral),
    ] {
        let mut details = models::unknown_details();
        details.reasoning_supported = Some(true);
        details.effort_levels = vec!["high".into()];
        let mut destination = CloudDestination {
            key: Uuid::new_v4().to_string(),
            active: ActiveCloud {
                selection: Selection {
                    provider_id: id.into(),
                    model_id: "example".into(),
                },
                provider_name: id.into(),
                base_url: "https://example.org".into(),
                kind,
                output_limit_supported: true,
                model: CloudModel {
                    id: "example".into(),
                    name: "Example".into(),
                    details,
                    supported_parameters: None,
                },
            },
        };
        let mut body = json!({"messages":[{"role":"user","content":"Question"},{"role":"assistant","content":"Earlier","reasoning_content":"Earlier reasoning"},{"role":"assistant","content":"Tool round"}],"tools":[],"id_slot":0,"cache_prompt":true,"chat_template_kwargs":{},"timings_per_token":true});
        requests::reasoning(&mut body, &destination, "on", "high").unwrap();
        assert!(body
            .get(if kind == ProviderKind::OpenRouter {
                "reasoning"
            } else {
                "reasoning_effort"
            })
            .is_some());
        let wire = requests::wire_body(&body, &destination);
        assert!(wire.get("id_slot").is_none());
        if kind == ProviderKind::DeepSeek {
            assert_eq!(
                wire["messages"][1]["reasoning_content"],
                "Earlier reasoning"
            );
            assert_eq!(wire["messages"][2]["reasoning_content"], "");
        } else {
            assert!(wire["messages"][1].get("reasoning_content").is_none());
        }
        body.as_object_mut().unwrap().remove("tools");
        assert!(requests::wire_body(&body, &destination)["messages"][1]
            .get("reasoning_content")
            .is_none());

        let mut effort_only = json!({});
        requests::reasoning(&mut effort_only, &destination, "auto", "high").unwrap();
        match kind {
            ProviderKind::DeepSeek => assert_eq!(effort_only["thinking"]["type"], "enabled"),
            ProviderKind::OpenRouter => assert_eq!(effort_only["reasoning"]["enabled"], true),
            ProviderKind::Mistral => {
                assert_eq!(effort_only["reasoning_effort"], "high");
                let details = &mut destination.active.model.details;
                details.effort_levels.push("none".into());
                models::fill_documented_details(kind, "example", details);
                assert_eq!(details.reasoning_toggle_supported, Some(true));
                let mut legacy_off = json!({});
                requests::reasoning(&mut legacy_off, &destination, "on", "none").unwrap();
                assert_eq!(legacy_off["reasoning_effort"], "none");
                let mut on = json!({});
                requests::reasoning(&mut on, &destination, "on", "auto").unwrap();
                assert_eq!(on["reasoning_effort"], "high");
            }
            ProviderKind::Custom => unreachable!(),
        }
        destination.active.model.details.reasoning_required = Some(true);
        let mut mandatory = json!({});
        requests::reasoning(&mut mandatory, &destination, "off", "high").unwrap();
        assert_eq!(mandatory, json!({}));
    }
}

#[tokio::test]
async fn cancellation_keeps_partial_text_and_cloud_selection_only_stops_owned_processes() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let runtime = runtime(root.path(), &fixture);
    let selection = configured(&runtime.cloud, "openrouter").await;
    let mut unrelated = std::process::Command::new("sleep")
        .arg("60")
        .spawn()
        .unwrap();
    let owned = std::process::Command::new("sleep")
        .arg("60")
        .process_group(0)
        .spawn()
        .unwrap();
    runtime.server.lock().unwrap().child = Some(owned);
    runtime.choose_cloud_model(selection.clone()).unwrap();
    assert!(runtime.server.lock().unwrap().child.is_none());
    assert!(unrelated.try_wait().unwrap().is_none());
    unrelated.kill().unwrap();
    unrelated.wait().unwrap();
    let mut prefs = runtime.preferences.read().unwrap();
    prefs
        .cloud_notice_seen
        .insert("openrouter".into(), "https://openrouter.ai/api/v1".into());
    runtime.preferences.save(&prefs).unwrap();
    fixture.respond(
        200,
        "Content-Type: text/event-stream\r\nX-Fixture-Hold: true\r\n",
        "data: {\"choices\":[{\"delta\":{\"content\":\"Partial\"}}]}\n\n",
    );
    let turn = request(selection.clone());
    let id = turn.request_id;
    let mut text = String::new();
    assert_eq!(
        runtime
            .generate(turn, |delta| {
                text.push_str(&delta.content);
                assert!(runtime.stop_cloud_model(selection.clone()).is_err());
                assert!(runtime.choose_cloud_model(selection.clone()).is_err());
                runtime.cancel(id)?;
                Ok(())
            })
            .await
            .unwrap(),
        "stopped"
    );
    let mut stale = selection.clone();
    stale.model_id.push_str("-stale");
    assert!(runtime.stop_cloud_model(stale).is_err());
    runtime.stop_cloud_model(selection.clone()).unwrap();
    assert!(runtime.cloud.active().unwrap().is_none());
    assert!(runtime.stop_cloud_model(selection.clone()).is_err());
    runtime.choose_cloud_model(selection).unwrap();
    assert!(runtime.cloud.active().unwrap().is_some());
    assert_eq!(text, "Partial");
}

#[tokio::test]
async fn deepseek_tool_rounds_replay_all_reasoning_from_history() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let mut runtime = runtime(root.path(), &fixture);
    runtime.web_search = crate::web_search::WebSearchService::with_provider(Arc::new(
        crate::web_search::providers::mock::MockProvider::default(),
    ));
    fixture.respond(
        200,
        "",
        r#"{"data":[{"id":"deepseek-flash","context_window":1048576}]}"#,
    );
    let selection = configured_model(&runtime.cloud, "deepseek", "deepseek-flash").await;
    runtime.choose_cloud_model(selection.clone()).unwrap();
    let mut prefs = runtime.preferences.read().unwrap();
    prefs
        .cloud_notice_seen
        .insert("deepseek".into(), "https://api.deepseek.com".into());
    runtime.preferences.save(&prefs).unwrap();
    fixture.respond(200, "Content-Type: text/event-stream\r\nX-Fixture-Tools: true\r\n", "data: {\"choices\":[{\"delta\":{\"content\":\"Final answer\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n");
    let mut turn = request(selection);
    turn.web_search = true;
    turn.messages.insert(
        0,
        ChatMessage {
            role: "assistant".into(),
            content: "Earlier answer".into(),
            reasoning_content: Some("Earlier reasoning".into()),
        },
    );
    assert_eq!(
        runtime.generate(turn, |_| Ok(())).await.unwrap(),
        "complete"
    );
    let calls = fixture.requests.lock().unwrap();
    let posts: Vec<_> = calls
        .iter()
        .filter(|(path, _)| path.starts_with("POST"))
        .collect();
    assert_eq!(posts.len(), 2);
    for (_, body) in &posts {
        assert_eq!(
            body["messages"][0]["reasoning_content"],
            "Earlier reasoning"
        );
    }
    let tool_turn = posts[1].1["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|message| message.get("tool_calls").is_some())
        .unwrap();
    assert_eq!(tool_turn["reasoning_content"], "Tool reasoning");
}

#[tokio::test]
async fn bot_cloud_requires_distinct_recipient_consent_and_verified_context() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let runtime = runtime(root.path(), &fixture);
    let selection = configured(&runtime.cloud, "openrouter").await;
    let active = runtime
        .choose_cloud_model(selection.clone())
        .unwrap()
        .active
        .unwrap();
    let folder = root.path().join("workspace");
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("fixture.txt"), "Synthetic private contents").unwrap();
    let pick = runtime.bot_pick(vec![folder], true).unwrap();
    let call = |action| runtime.bot_action(serde_json::from_value(action).unwrap());
    let draft = json!({"name":"Example","task":"Describe this document","kind":"custom","source":pick["key"],"notes":false,"schedule":{"mode":"manual"}});
    let preview = || call(json!({"action":"try","draft":draft}));
    let before = fixture.count();
    assert!(preview().await.unwrap_err().contains("64K"));
    assert_eq!(fixture.count(), before);
    fixture.respond(
        200,
        "",
        r#"{"data":[{"id":"example","context_length":65536}]}"#,
    );
    runtime.cloud.refresh("openrouter").await.unwrap();
    let mut prefs = runtime.preferences.read().unwrap();
    prefs
        .cloud_file_notice_seen
        .insert("openrouter".into(), active.base_url.clone());
    prefs
        .cloud_notice_seen
        .insert("openrouter".into(), active.base_url.clone());
    prefs
        .cloud_bot_notice_seen
        .insert("openrouter".into(), "https://other.invalid".into());
    runtime.preferences.save(&prefs).unwrap();
    let before = fixture.count();
    assert!(preview().await.unwrap_err().contains("sharing notice"));
    assert_eq!(fixture.count(), before);
    prefs
        .cloud_bot_notice_seen
        .insert("openrouter".into(), active.base_url);
    runtime.preferences.save(&prefs).unwrap();
    fixture.respond(200,"", &json!({"choices":[{"finish_reason":"stop","message":{"content":json!({"assessment":"supported","answer":"Synthetic","quote":"Synthetic private contents","uncertain":"","tags":[]}).to_string()}}]}).to_string());
    let row = preview().await.unwrap();
    assert_eq!(row["quote"], "Synthetic private contents", "{row}");
    assert_eq!(row["model"], "Cloud · OpenRouter · example");
    let requests = fixture.requests.lock().unwrap();
    let (path, body) = requests.last().unwrap();
    assert!(path.contains("chat/completions"));
    assert_eq!(body["model"], "example");
    assert_eq!(body["stream"], false);
    assert!(body.get("tools").is_none());
    assert!(body.get("chat_template_kwargs").is_none());
    assert!(body["messages"]
        .to_string()
        .contains("Synthetic private contents"));
}

#[tokio::test]
async fn bot_schedule_waits_for_automatic_consent_and_keeps_the_original_recipient() {
    let root = tempfile::tempdir().unwrap();
    let fixture = HttpFixture::new();
    let folder = root.path().join("inputs");
    std::fs::create_dir(&folder).unwrap();
    std::fs::write(folder.join("input.md"), "Synthetic private contents").unwrap();
    let id = {
        let runtime = runtime(root.path(), &fixture);
        let pick = runtime.bot_pick(vec![folder], true).unwrap();
        let draft = json!({"name":"Example","task":"Describe","kind":"custom","source":pick["key"],"notes":false,"schedule":{"mode":"hours","hours":2}});
        runtime
            .bot_action(serde_json::from_value(json!({"action":"save","draft":draft})).unwrap())
            .await
            .unwrap()
    };
    let path = root
        .path()
        .join("data/bots")
        .join(format!("{}.json", id.as_str().unwrap()));
    let mut data: Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    data["next"] = json!(1);
    std::fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
    let runtime = runtime(root.path(), &fixture);
    fixture.respond(
        200,
        "",
        r#"{"data":[{"id":"example","context_length":65536}]}"#,
    );
    let selection = configured(&runtime.cloud, "openrouter").await;
    let active = runtime
        .choose_cloud_model(selection.clone())
        .unwrap()
        .active
        .unwrap();
    let mut prefs = runtime.preferences.read().unwrap();
    prefs
        .cloud_bot_notice_seen
        .insert("openrouter".into(), active.base_url.clone());
    runtime.preferences.save(&prefs).unwrap();
    let before = fixture.count();
    runtime.scheduled_bot().await.unwrap();
    assert_eq!(fixture.count(), before);
    let list = || runtime.bot_action(serde_json::from_value(json!({"action":"list"})).unwrap());
    assert_eq!(list().await.unwrap()["due"], json!([id]));
    prefs
        .cloud_automatic_bot_notice_seen
        .insert("openrouter".into(), active.base_url);
    runtime.preferences.save(&prefs).unwrap();
    fixture.respond(200, "X-Fixture-Hold: yes\r\n", "private upstream body");
    let switch = async {
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            while fixture.count() == before {
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        runtime.stop_cloud_model(selection).unwrap();
        assert_eq!(list().await.unwrap()["job"]["id"], id);
        runtime
            .bot_action(serde_json::from_value(json!({"action":"stop","id":id})).unwrap())
            .await
            .unwrap();
    };
    let (result, ()) = tokio::join!(runtime.scheduled_bot(), switch);
    assert!(!result.unwrap_err().contains("private upstream body"));
    let snapshot = list().await.unwrap();
    assert!(snapshot["job"].is_null());
    assert_eq!(snapshot["due"], json!([]));
    assert_eq!(fixture.count(), before + 1);
}
