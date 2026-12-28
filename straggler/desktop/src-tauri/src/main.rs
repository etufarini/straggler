#[cfg(all(feature = "native-tests", not(debug_assertions)))]
compile_error!("Desktop automation must never be included in a release build.");

#[cfg(feature = "packaging-probe")]
mod packaging_probe;

use std::{path::PathBuf, sync::Arc};
use straggler_desktop::attachments::progress::{self, Import};
use straggler_desktop::{
    history::Conversation, ChatRequest, Configuration, Listener, Result, Runtime, Settings, Status,
};
use tauri::{ipc::Channel, Emitter, Manager, State};
use uuid::Uuid;

struct Application(Result<Arc<Runtime>>);

#[derive(serde::Serialize)]
struct Response {
    status: String,
    content: String,
    reasoning: String,
    error: Option<String>,
    metrics: Option<straggler_desktop::stream::GenerationMetrics>,
    sources: Vec<straggler_desktop::web_search::citations::Source>,
    #[serde(rename = "webSearch")]
    web_search: Option<straggler_desktop::web_search::turn::TurnSummary>,
    #[serde(rename = "fileTools", skip_serializing_if = "Option::is_none")]
    file_tools: Option<straggler_desktop::file_tools::Activity>,
    #[serde(rename = "fileOperations", skip_serializing_if = "Vec::is_empty")]
    file_operations: Vec<straggler_desktop::file_tools::OperationActivity>,
    #[serde(rename = "localFileProviders", skip_serializing_if = "Option::is_none")]
    local_file_providers: Option<Vec<String>>,
}

fn runtime(state: &State<'_, Application>) -> Result<Arc<Runtime>> {
    state.0.clone()
}

// Native automation needs an actual hidden window when a runner's window manager
// ignores minimize requests. This command is absent from production builds.
#[cfg(feature = "native-tests")]
#[tauri::command]
fn test_window_visibility(visible: bool, window: tauri::WebviewWindow) -> Result<()> {
    if visible {
        window.show()
    } else {
        window.hide()
    }
    .map_err(|e| e.to_string())
}

#[cfg(all(feature = "native-tests", debug_assertions))]
#[tauri::command]
fn test_data_dir(state: State<'_, Application>) -> Result<PathBuf> {
    Ok(runtime(&state)?.test_data_dir())
}

#[tauri::command]
async fn configuration(state: State<'_, Application>) -> Result<Configuration> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.inspect())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn backend_release(
    state: State<'_, Application>,
) -> Result<straggler_desktop::backend_release::BackendRelease> {
    runtime(&state)?.backend_release().await
}

#[tauri::command]
async fn apply_settings(
    settings: Settings,
    state: State<'_, Application>,
) -> std::result::Result<Configuration, straggler_desktop::workspace::ConfigurationError> {
    let runtime =
        runtime(&state).map_err(straggler_desktop::workspace::ConfigurationError::from)?;
    tauri::async_runtime::spawn_blocking(move || runtime.configure(settings))
        .await
        .map_err(|e| e.to_string())
        .and_then(|result| result)
        .map_err(straggler_desktop::workspace::ConfigurationError::from)
}

#[tauri::command]
async fn save_chat_defaults(
    temporary_for: Option<String>,
    values: std::collections::BTreeMap<String, String>,
    state: State<'_, Application>,
) -> std::result::Result<Configuration, straggler_desktop::workspace::ConfigurationError> {
    let runtime =
        runtime(&state).map_err(straggler_desktop::workspace::ConfigurationError::from)?;
    tauri::async_runtime::spawn_blocking(move || runtime.save_chat_values(values, temporary_for))
        .await
        .map_err(|error| error.to_string())
        .and_then(|result| result)
        .map_err(straggler_desktop::workspace::ConfigurationError::from)
}

#[tauri::command]
async fn configuration_action(
    action: straggler_desktop::configuration::setups::Action,
    state: State<'_, Application>,
) -> Result<straggler_desktop::configuration::setups::Library> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.configuration_action(action))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn choose_configuration_import(
    app: tauri::AppHandle,
) -> Result<Option<straggler_desktop::configuration::setups::Transfer>> {
    use tauri_plugin_dialog::DialogExt;
    #[cfg(target_os = "linux")]
    if straggler_desktop::platform::models_picker::requires_portal() {
        let selected =
            straggler_desktop::platform::models_picker::choose_file("Import configuration").await?;
        return tauri::async_runtime::spawn_blocking(move || {
            selected
                .as_deref()
                .map(straggler_desktop::configuration::setups::read_import)
                .transpose()
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Import configuration")
            .add_filter("Straggler configuration", &["json", "conf"])
            .blocking_pick_file()
            .map(|selected| {
                let path = selected.into_path().map_err(|error| error.to_string())?;
                straggler_desktop::configuration::setups::read_import(&path)
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn preview_profile(name: String, state: State<'_, Application>) -> Result<Settings> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.preview_profile(&name))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn workspace_action(
    action: String,
    arguments: Vec<String>,
    targets: Vec<Listener>,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.workspace_action(&action, arguments, targets)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn choose_models_folder(
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<Option<Configuration>> {
    use tauri_plugin_dialog::DialogExt;
    let runtime = runtime(&state)?;
    #[cfg(target_os = "linux")]
    if straggler_desktop::platform::models_picker::requires_portal() {
        let selected = straggler_desktop::platform::models_picker::choose_folder().await?;
        return tauri::async_runtime::spawn_blocking(move || {
            selected
                .map(|path| runtime.select_model_folder(&path))
                .transpose()
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .set_title("Choose models folder")
            .blocking_pick_folder();
        selected
            .map(|selected| {
                let path = selected.into_path().map_err(|error| error.to_string())?;
                runtime.select_model_folder(&path)
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn choose_model_file(
    kind: straggler_desktop::configuration::model_files::ModelFileKind,
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let runtime = runtime(&state)?;
    #[cfg(target_os = "linux")]
    if straggler_desktop::platform::models_picker::requires_portal() {
        let selected =
            straggler_desktop::platform::models_picker::choose_file(kind.title()).await?;
        return tauri::async_runtime::spawn_blocking(move || {
            selected
                .map(|path| runtime.select_model_file(kind, &path))
                .transpose()
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(kind.title())
            .add_filter("Model file", kind.extensions())
            .add_filter("All files", &["*"])
            .blocking_pick_file()
            .map(|selected| {
                let path = selected.into_path().map_err(|error| error.to_string())?;
                runtime.select_model_file(kind, &path)
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn create_models_folder(
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<Configuration> {
    let directory = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("models");
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.create_models_folder(&directory))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn models_folder_info(
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    let default = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("models");
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let config = runtime.inspect()?;
        let (free, error) = if config.models_dir.is_empty() { (None, None) } else {
            match straggler_desktop::platform::available_disk_bytes(std::path::Path::new(&config.models_dir)) {
                Ok(free) => (Some(free), None), Err(error) => (None, Some(error)),
            }
        };
        Ok(serde_json::json!({"path": config.models_dir, "defaultPath": default, "freeBytes": free, "error": error}))
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cloud_status(
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.cloud.status())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cloud_add_provider(
    name: String,
    base_url: String,
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.cloud.add_custom(name, base_url))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cloud_models_show(
    provider_id: String,
    shown: Vec<String>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.cloud.show_models(&provider_id, shown))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn cloud_key_save(
    provider_id: String,
    key: Option<String>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    runtime(&state)?.cloud.save_key(&provider_id, key).await
}

#[tauri::command]
async fn cloud_models_refresh(
    provider_id: String,
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    runtime(&state)?.cloud.refresh(&provider_id).await
}

#[tauri::command]
fn cloud_stop_model(
    selection: straggler_desktop::cloud::Selection,
    state: State<'_, Application>,
) -> Result<()> {
    runtime(&state)?.stop_cloud_model(selection)
}

#[tauri::command]
async fn cloud_use_model(
    selection: straggler_desktop::cloud::Selection,
    state: State<'_, Application>,
) -> Result<straggler_desktop::cloud::CloudStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.choose_cloud_model(selection))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn web_search_status(
    refresh: bool,
    state: State<'_, Application>,
) -> Result<straggler_desktop::web_search::SearchStatus> {
    let runtime = runtime(&state)?;
    let preferences = runtime.preferences.read()?;
    Ok(runtime.web_search.status(&preferences, refresh).await)
}
#[tauri::command]
async fn web_search_key_save(
    key: Option<String>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::web_search::SearchStatus> {
    let runtime = runtime(&state)?;
    let preferences = runtime.preferences.read()?;
    runtime.web_search.save_key(&preferences, key).await
}
#[tauri::command]
async fn open_web_url(url: String) -> Result<()> {
    let url = straggler_desktop::external_links::sanitize(&url)?;
    tauri::async_runtime::spawn_blocking(move || {
        straggler_desktop::platform::open_web_url(url.as_str())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hf_token_status(
    state: State<'_, Application>,
) -> Result<straggler_desktop::huggingface::TokenStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.hugging_face.token_status())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn hf_token_save(
    token: Option<String>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::huggingface::TokenStatus> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.hugging_face.save_token(token.as_deref()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hf_search(
    query: String,
    state: State<'_, Application>,
) -> Result<straggler_desktop::huggingface::api::SearchResults> {
    runtime(&state)?.hugging_face.search(&query).await
}

#[tauri::command]
async fn hf_repository(
    repository: String,
    revision: String,
    state: State<'_, Application>,
) -> Result<straggler_desktop::huggingface::api::Repository> {
    runtime(&state)?
        .hugging_face
        .repository(&repository, &revision)
        .await
}

#[tauri::command]
async fn hf_download_start(
    repository: String,
    revision: String,
    files: Vec<String>,
    state: State<'_, Application>,
) -> Result<Uuid> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.download_hf(&repository, &revision, &files)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hf_downloads(
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::huggingface::downloads::Download>> {
    runtime(&state)?.hugging_face.downloads.list()
}

#[tauri::command]
async fn hf_download_control(
    id: Uuid,
    action: String,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || match action.as_str() {
        "pause" => runtime.hugging_face.downloads.control(id, false),
        "cancel" => runtime.hugging_face.downloads.control(id, true),
        "resume" => runtime.resume_hf(id),
        _ => Err("Unknown download action.".into()),
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hf_pause_all(state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    runtime.hugging_face.downloads.pause_all()?;
    for _ in 0..100 {
        if !runtime.hugging_face.downloads.is_active()? {
            return Ok(());
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    Err("Downloads are still pausing. Wait a moment and retry closing.".into())
}

#[tauri::command]
async fn start_server(model: String, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.start(model))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn start_last_server(
    revision: String,
    state: State<'_, Application>,
) -> Result<Configuration> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.start_last(&revision))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stop_server(state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.stop())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn temporary_begin(id: Uuid, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.begin_temporary(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn temporary_finish(
    id: Uuid,
    conversation: Option<Conversation>,
    restart: bool,
    state: State<'_, Application>,
) -> Result<Option<String>> {
    let runtime = runtime(&state)?;
    let erase_failed = runtime.erase_temporary_slot(id).await.is_err();
    let warning = tauri::async_runtime::spawn_blocking(move || {
        runtime.finish_temporary(id, conversation, restart)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(warning.or_else(|| {
        erase_failed
            .then(|| "The temporary backend was stopped to clear its slot and RAM caches.".into())
    }))
}

#[tauri::command]
fn import_status(id: Uuid, stop: bool) -> Result<Option<progress::Progress>> {
    progress::status(id, stop)
}

#[tauri::command]
async fn temporary_attachment_add(
    import_id: Option<Uuid>,
    id: Uuid,
    path: PathBuf,
    state: State<'_, Application>,
) -> Result<straggler_desktop::attachments::Attachment> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = Import::begin(import_id)?;
        runtime.temporary_attachment(id, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn temporary_attachment_remove(
    id: Uuid,
    attachment_id: Uuid,
    state: State<'_, Application>,
) -> Result<()> {
    runtime(&state)?.remove_temporary_attachment(id, attachment_id)
}

#[tauri::command]
async fn server_status(state: State<'_, Application>) -> Result<Status> {
    runtime(&state)?.status().await
}

#[tauri::command]
async fn server_details(
    state: State<'_, Application>,
) -> Result<straggler_desktop::model::ServerDetails> {
    runtime(&state)?.server_details().await
}

#[tauri::command]
async fn file_tools_connect(
    app: tauri::AppHandle,
    chat_id: Uuid,
    draft: Option<Conversation>,
    state: State<'_, Application>,
) -> Result<Option<straggler_desktop::file_tools::Connection>> {
    use tauri_plugin_dialog::DialogExt;
    let runtime = runtime(&state)?;
    let title = "Connect a folder to this chat";
    #[cfg(target_os = "linux")]
    if straggler_desktop::platform::models_picker::requires_portal() {
        let selected = straggler_desktop::platform::models_picker::choose_directory(title).await?;
        return tauri::async_runtime::spawn_blocking(move || {
            selected
                .map(|path| runtime.link_file_tools(chat_id, &path, draft.as_ref()))
                .transpose()
        })
        .await
        .map_err(|error| error.to_string())?;
    }
    tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title(title)
            .blocking_pick_folder()
            .map(|selected| {
                let path = selected.into_path().map_err(|error| error.to_string())?;
                runtime.link_file_tools(chat_id, &path, draft.as_ref())
            })
            .transpose()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_remembered(
    chat_id: Uuid,
    state: State<'_, Application>,
) -> Result<Option<String>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.remembered_file_tool_folder(chat_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_preferences(
    chat_id: Uuid,
    state: State<'_, Application>,
) -> Result<Option<straggler_desktop::file_tools::FilePreferences>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.remembered_file_tool_preferences(chat_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_set_preferences(
    chat_id: Uuid,
    grant_id: Option<Uuid>,
    settings: straggler_desktop::file_tools::FileSettings,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::FilePreferences> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.set_file_tool_preferences(chat_id, grant_id, settings)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_agents(
    chat_id: Uuid,
    grant_id: Uuid,
    state: State<'_, Application>,
) -> Result<Option<straggler_desktop::file_tools::AgentsPreview>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.file_tool_agents(chat_id, grant_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_set_agents(
    chat_id: Uuid,
    grant_id: Uuid,
    approved: Option<String>,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.set_file_tool_agents(chat_id, grant_id, approved)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_resume(
    chat_id: Uuid,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::Connection> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.resume_file_tools(chat_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_disconnect(
    chat_id: Uuid,
    grant_id: Option<Uuid>,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.unlink_file_tools(chat_id, grant_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_review(
    chat_id: Uuid,
    grant_id: Uuid,
    proposal_id: Uuid,
    apply: bool,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::ReviewReport> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.review_file_tool_edit(chat_id, grant_id, proposal_id, apply)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_review_all(
    chat_id: Uuid,
    grant_id: Uuid,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::ReviewReport> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.review_all_file_tool_edits(chat_id, grant_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_changes(
    chat_id: Uuid,
    grant_id: Option<Uuid>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::ChangeLog> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.file_tool_changes(chat_id, grant_id))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_tools_undo(
    chat_id: Uuid,
    grant_id: Uuid,
    choice: straggler_desktop::file_tools::UndoChoice,
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::UndoReport> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.undo_file_tool_change(chat_id, grant_id, choice)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn file_recovery_list(
    state: State<'_, Application>,
) -> Result<straggler_desktop::file_tools::RecoveryList> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.file_recovery_list())
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn file_recovery_batch(
    ids: Vec<Uuid>,
    deleting: bool,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Application>,
) -> Result<bool> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.recover_selected_files(
            ids,
            deleting,
            |names| {
                let (action, warning) = if deleting {
                    ("Delete permanently", "This action cannot be undone.")
                } else {
                    ("Restore", "Select each original folder when prompted.")
                };
                app.dialog()
                    .message(format!(
                        "{} items\n{}\n\n{warning}",
                        names.len(),
                        names.join("\n")
                    ))
                    .title(format!("{action}?"))
                    .parent(&window)
                    .buttons(MessageDialogButtons::OkCancelCustom(
                        action.into(),
                        "Cancel".into(),
                    ))
                    .blocking_show()
            },
            |name| {
                app.dialog()
                    .file()
                    .set_title(format!("Select original folder: {name}"))
                    .blocking_pick_folder()
                    .map(|selected| selected.into_path().map_err(|e| e.to_string()))
                    .transpose()
            },
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn file_recovery_restore(
    id: Uuid,
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<bool> {
    use tauri_plugin_dialog::DialogExt;
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(selected) = app
            .dialog()
            .file()
            .set_title("Select the original linked folder")
            .blocking_pick_folder()
        else {
            return Ok(false);
        };
        let path = selected.into_path().map_err(|error| error.to_string())?;
        runtime.restore_recoverable_file(id, &path)?;
        Ok(true)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(target_os = "macos")]
#[tauri::command]
async fn file_recovery_delete(
    id: Uuid,
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: State<'_, Application>,
) -> Result<bool> {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let name = runtime.recoverable_file_name(id)?;
        let confirmed = app
            .dialog()
            .message(format!(
                "Permanently remove {name} from File recovery? This action cannot be undone."
            ))
            .title("Delete recoverable item")
            .parent(&window)
            .buttons(MessageDialogButtons::OkCancelCustom(
                "Delete permanently".into(),
                "Cancel".into(),
            ))
            .blocking_show();
        if confirmed {
            runtime.delete_recoverable_file(id)?;
        }
        Ok(confirmed)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn generate(
    request: ChatRequest,
    on_delta: Channel<straggler_desktop::stream::Delta>,
    app: tauri::AppHandle,
    state: State<'_, Application>,
) -> Result<Response> {
    let mut content = String::new();
    let mut reasoning = String::new();
    let mut metrics = straggler_desktop::stream::GenerationMetrics::default();
    let mut has_metrics = false;
    let mut sources = Vec::new();
    let mut web_search = None;
    let mut file_tools = None;
    let mut file_operations: Vec<straggler_desktop::file_tools::OperationActivity> = Vec::new();
    let mut local_file_providers = None;
    let result = runtime(&state)?
        .generate(request, |delta| {
            if let Some(value) = &delta.metrics {
                metrics.merge(value);
                has_metrics = true;
            }
            if let Some(value) = &delta.sources {
                sources = value.clone();
            }
            if let Some(value) = &delta.web_search {
                web_search = Some(value.clone());
            }
            if let Some(value) = &delta.file_tools {
                file_tools = Some(value.clone());
            }
            if let Some(value) = &delta.file_operation {
                // Native tool calls execute in order. Update the last call in place.
                match file_operations.last_mut() {
                    Some(last) if last.id == value.id => *last = value.clone(),
                    _ => file_operations.push(value.clone()),
                }
            }
            if let Some(value) = &delta.local_file_providers {
                local_file_providers = Some(value.clone());
            }
            for event in &delta.web_events {
                app.emit(event.name, &event.payload)
                    .map_err(|e| e.to_string())?;
            }
            if delta.replace_content {
                content.clear();
            }
            content.push_str(&delta.content);
            reasoning.push_str(&delta.reasoning);
            on_delta.send(delta).map_err(|e| e.to_string())
        })
        .await;
    let (status, error) = match result {
        Ok(status) => (status, None),
        Err(error) => ("error".into(), Some(error)),
    };
    if !matches!(status.as_str(), "complete" | "length") {
        if let Some(activity) = &mut file_tools {
            activity.proposals.clear();
        }
    }
    // The final snapshot is authoritative even if IPC deltas are still queued.
    Ok(Response {
        status,
        metrics: has_metrics.then_some(metrics),
        sources,
        web_search,
        file_tools,
        file_operations,
        local_file_providers,
        content,
        reasoning,
        error,
    })
}

#[tauri::command]
fn cancel_generation(request_id: Uuid, state: State<'_, Application>) -> Result<()> {
    runtime(&state)?.cancel(request_id)
}

#[tauri::command]
async fn write_export(path: PathBuf, contents: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        straggler_desktop::files::write_atomic(&path, contents.as_bytes())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompts_export(ids: Vec<Uuid>, state: State<'_, Application>) -> Result<String> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let presets = runtime.system_prompts.list()?;
        let selected = ids
            .iter()
            .map(|id| {
                presets
                    .iter()
                    .find(|preset| &preset.id == id)
                    .map(|preset| preset.content.clone())
                    .ok_or_else(|| "The preset no longer exists.".to_owned())
            })
            .collect::<Result<Vec<_>>>()?;
        straggler_desktop::system_prompts::export(selected)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompts_list(
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::system_prompts::Preset>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.system_prompts.list())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompt_save(
    id: Option<Uuid>,
    preset: straggler_desktop::system_prompts::PresetText,
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::system_prompts::Preset>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.system_prompts.save(id, preset))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompts_batch(
    expected: Vec<straggler_desktop::system_prompts::Preset>,
    next: Vec<straggler_desktop::system_prompts::Preset>,
    confirmed: bool,
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::system_prompts::Preset>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.system_prompts.batch(expected, next, confirmed)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn configurations_export(
    path: PathBuf,
    names: Vec<String>,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.export_configurations(&path, names))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompt_delete(
    id: Uuid,
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::system_prompts::Preset>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.system_prompts.delete(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompts_import(
    choices: Vec<straggler_desktop::system_prompts::ImportChoice>,
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::system_prompts::Preset>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.system_prompts.import(choices))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn system_prompts_read_import(
    path: PathBuf,
) -> Result<Vec<straggler_desktop::system_prompts::PresetText>> {
    tauri::async_runtime::spawn_blocking(move || {
        straggler_desktop::system_prompts::read_import(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_list(state: State<'_, Application>) -> Result<Vec<Conversation>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.history.list())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_save(conversation: Conversation, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    runtime.ensure_persistent(conversation.id)?;
    tauri::async_runtime::spawn_blocking(move || runtime.history.save(&conversation))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn tokenize_text(content: String, state: State<'_, Application>) -> Result<usize> {
    runtime(&state)?.tokenize_text(&content).await
}

#[tauri::command]
async fn prompt_tokens(
    messages: Vec<straggler_desktop::ChatMessage>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::tokens::PromptTokens> {
    runtime(&state)?.prompt_tokens(messages).await
}

#[tauri::command]
async fn attachment_add(
    import_id: Option<Uuid>,
    id: Uuid,
    path: PathBuf,
    state: State<'_, Application>,
) -> Result<Conversation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = Import::begin(import_id)?;
        let chat = runtime.history.add_attachment(id, &path)?;
        runtime.warm_files(
            id,
            false,
            chat.attachments
                .iter()
                .filter(|a| a.image.is_none())
                .map(|a| a.id)
                .collect(),
        );
        Ok(chat)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn attachment_remove(
    id: Uuid,
    attachment_id: Uuid,
    state: State<'_, Application>,
) -> Result<Conversation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = runtime.history.remove_attachment(id, attachment_id)?;
        runtime.forget_vectors(id, false)?;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn attachment_download(
    id: Uuid,
    attachment_id: Uuid,
    destination: PathBuf,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime
            .history
            .download_attachment(id, attachment_id, &destination)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_conversation_import(
    path: PathBuf,
) -> Result<straggler_desktop::conversation_import::ImportedConversation> {
    tauri::async_runtime::spawn_blocking(move || {
        straggler_desktop::conversation_import::read(&path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn read_conversation_imports(
    paths: Vec<PathBuf>,
) -> Result<Vec<straggler_desktop::conversation_import::ImportedConversation>> {
    tauri::async_runtime::spawn_blocking(move || {
        straggler_desktop::conversation_import::read_many(paths)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_import_many(
    chats: Vec<Conversation>,
    state: State<'_, Application>,
) -> Result<Vec<Conversation>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.projects.import_chats(&runtime.history, chats)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_create(conversation: Conversation, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    runtime.ensure_persistent(conversation.id)?;
    tauri::async_runtime::spawn_blocking(move || runtime.history.create(&conversation))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_search_text(query: String, state: State<'_, Application>) -> Result<Vec<Uuid>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.history.search_text(&query))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn history_branch(
    id: Uuid,
    message_id: Uuid,
    state: State<'_, Application>,
) -> Result<Conversation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.branch_conversation(id, message_id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_duplicate(id: Uuid, state: State<'_, Application>) -> Result<Conversation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.duplicate_conversation(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn history_delete(id: Uuid, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.delete_conversation(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn projects_list(
    state: State<'_, Application>,
) -> Result<Vec<straggler_desktop::projects::ProjectView>> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.projects.list(&runtime.history))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn file_search(
    request: straggler_desktop::embedding::Action,
    state: State<'_, Application>,
) -> Result<straggler_desktop::embedding::Status> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        tauri::async_runtime::block_on(runtime.file_search(request))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn attachment_search(
    id: Uuid,
    temporary: bool,
    query: String,
    budget: usize,
    selection: Option<straggler_desktop::project_search::SearchSelection>,
    include_method: Option<bool>,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (passages, enhanced) = tauri::async_runtime::block_on(runtime.lookup_files(
            id,
            Some(temporary),
            &query,
            budget,
            selection,
        ))?;
        if include_method == Some(true) {
            Ok(serde_json::json!({"passages":passages,"enhanced":enhanced}))
        } else {
            serde_json::to_value(passages).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_search(
    project_id: Uuid,
    query: String,
    budget: usize,
    selection: Option<straggler_desktop::project_search::SearchSelection>,
    include_method: Option<bool>,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let (passages, enhanced) = tauri::async_runtime::block_on(
            runtime.lookup_files(project_id, None, &query, budget, selection),
        )?;
        if include_method == Some(true) {
            Ok(serde_json::json!({"passages":passages,"enhanced":enhanced}))
        } else {
            serde_json::to_value(passages).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_file_text(
    project_id: Uuid,
    file_id: Uuid,
    state: State<'_, Application>,
) -> Result<String> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime
            .projects
            .file_text(&runtime.history, project_id, file_id)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_export(id: Uuid, path: PathBuf, state: State<'_, Application>) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.export_project(id, &path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_duplicate(
    id: Uuid,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.duplicate_project(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn project_save(
    project: straggler_desktop::projects::Project,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.save_project(project))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_file_add(
    import_id: Option<Uuid>,
    project_id: Uuid,
    replace_file_id: Option<Uuid>,
    path: PathBuf,
    characters_per_token: usize,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let _job = Import::begin(import_id)?;
        let saved = runtime.projects.add_or_replace_file(
            &runtime.history,
            project_id,
            &path,
            characters_per_token,
            replace_file_id,
        )?;
        if let Some(view) = &saved.project {
            runtime.warm_files(
                project_id,
                true,
                view.project
                    .files
                    .iter()
                    .filter(|f| f.included)
                    .map(|f| f.id)
                    .collect(),
            );
        }
        Ok(saved)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_files_remove(
    project_id: Uuid,
    ids: Vec<Uuid>,
    confirmed: bool,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    if !confirmed {
        return Err("Confirm removal first.".into());
    }
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = runtime
            .projects
            .remove_files(&runtime.history, project_id, ids)?;
        runtime.forget_vectors(project_id, true)?;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn attachments_remove(
    id: Uuid,
    ids: Vec<Uuid>,
    temporary: bool,
    confirmed: bool,
    state: State<'_, Application>,
) -> Result<Option<straggler_desktop::history::Conversation>> {
    if !confirmed {
        return Err("Confirm removal first.".into());
    }
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        if temporary {
            runtime.remove_temporary_attachments(id, ids)?;
            Ok(None)
        } else {
            let result = runtime.history.remove_attachments(id, ids)?;
            runtime.forget_vectors(id, false)?;
            Ok(Some(result))
        }
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn project_file_remove(
    project_id: Uuid,
    file_id: Uuid,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let result = runtime
            .projects
            .remove_file(&runtime.history, project_id, file_id)?;
        runtime.forget_vectors(project_id, true)?;
        Ok(result)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_move_chat(
    conversation_id: Uuid,
    project_id: Option<Uuid>,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        runtime.move_project_chat(conversation_id, project_id)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_batch(
    request: straggler_desktop::projects::BatchRequest,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.apply_batch(request))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_delete(
    project_id: Uuid,
    delete_chats: bool,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.delete_project(project_id, delete_chats))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn project_undo(
    token: Uuid,
    state: State<'_, Application>,
) -> Result<straggler_desktop::projects::ProjectMutation> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.undo_project(token))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn preferences_read(
    state: State<'_, Application>,
) -> Result<straggler_desktop::preferences::UiPreferences> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.preferences.read())
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn preferences_save(
    preferences: straggler_desktop::preferences::UiPreferences,
    state: State<'_, Application>,
) -> Result<()> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || runtime.preferences.save(&preferences))
        .await
        .map_err(|e| e.to_string())?
}

fn native_environment() -> Result<straggler_desktop::configuration::environment::Environment> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    let bundled = straggler_desktop::platform::bundled_server(&executable);
    straggler_desktop::configuration::environment::Environment::capture(bundled)
}

fn shutdown_on_signals(handle: tauri::AppHandle, runtime: Arc<Runtime>) {
    tauri::async_runtime::spawn(async move {
        use tokio::signal::unix::{signal, SignalKind};
        let signals = (
            signal(SignalKind::terminate()),
            signal(SignalKind::interrupt()),
            signal(SignalKind::hangup()),
        );
        let (Ok(mut terminate), Ok(mut interrupt), Ok(mut hangup)) = signals else {
            let _ = handle.emit(
                "shutdown-error",
                "Could not register desktop shutdown signals.",
            );
            return;
        };
        loop {
            tokio::select! {
                _ = terminate.recv() => {},
                _ = interrupt.recv() => {},
                _ = hangup.recv() => {},
            }
            let runtime = runtime.clone();
            let result = tauri::async_runtime::spawn_blocking(move || runtime.shutdown())
                .await
                .map_err(|e| e.to_string())
                .and_then(|result| result);
            match result {
                Ok(()) => {
                    handle.exit(0);
                    break;
                }
                Err(error) => {
                    let _ = handle.emit("shutdown-error", error);
                }
            }
        }
    });
}

fn schedule_bots(runtime: &Arc<Runtime>) {
    let weak = Arc::downgrade(runtime);
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(15)).await;
            let Some(runtime) = weak.upgrade() else { break };
            // Errors are recorded on the bot, or surfaced by the next storage read.
            let _ = tauri::async_runtime::spawn_blocking(move || {
                tauri::async_runtime::block_on(runtime.scheduled_bot())
            })
            .await;
        }
    });
}

fn main() {
    let context = tauri::generate_context!();
    if std::env::args().nth(1).as_deref() == Some("--straggler-check") {
        if cfg!(feature = "custom-protocol") && context.assets().get(&"index.html".into()).is_none()
        {
            eprintln!("The compiled desktop is missing its embedded interface.");
            std::process::exit(1);
        }
        println!("Straggler desktop {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    if cfg!(feature = "packaging-probe") {
        #[cfg(feature = "packaging-probe")]
        packaging_probe::run(context);
        return;
    }
    let builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    #[cfg(all(feature = "native-tests", debug_assertions))]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    let app = builder
        .setup(|app| {
            let runtime = native_environment()
                .and_then(|environment| {
                    let data = environment.data.join("desktop");
                    Runtime::new(environment, data)
                })
                .map(Arc::new);
            if let Ok(runtime) = &runtime {
                if let Ok(directory) = app.path().app_data_dir() {
                    let directory = directory.join("models");
                    let _ = runtime.allow_default_models_folder(
                        &directory.canonicalize().unwrap_or(directory),
                    );
                }
                use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
                let handle = app.handle().clone();
                let _ = runtime.bash_confirm.set(Arc::new(move |command| {
                    let (send, receive) = std::sync::mpsc::channel();
                    let escaped = command
                        .chars()
                        .flat_map(char::escape_debug)
                        .collect::<String>();
                    handle
                        .dialog()
                        .message(format!(
                            "Run this command in the isolated Linux workspace?\n\n{escaped}"
                        ))
                        .title("Run Bash")
                        .buttons(MessageDialogButtons::OkCancelCustom(
                            "Run".into(),
                            "Cancel".into(),
                        ))
                        .show(move |confirmed| {
                            let _ = send.send(confirmed);
                        });
                    receive
                }));
                schedule_bots(runtime);
                shutdown_on_signals(app.handle().clone(), runtime.clone());
            }
            app.manage(Application(runtime));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            bot_action,
            bot_pick,
            bot_import,
            bot_save,
            #[cfg(feature = "native-tests")]
            test_window_visibility,
            #[cfg(feature = "native-tests")]
            test_data_dir,
            configuration,
            backend_release,
            apply_settings,
            save_chat_defaults,
            preview_profile,
            configuration_action,
            choose_configuration_import,
            workspace_action,
            choose_models_folder,
            choose_model_file,
            create_models_folder,
            models_folder_info,
            cloud_status,
            cloud_add_provider,
            cloud_models_show,
            cloud_key_save,
            cloud_models_refresh,
            cloud_use_model,
            cloud_stop_model,
            web_search_status,
            web_search_key_save,
            open_web_url,
            hf_token_status,
            hf_token_save,
            hf_search,
            hf_repository,
            hf_download_start,
            hf_downloads,
            hf_download_control,
            hf_pause_all,
            start_server,
            start_last_server,
            stop_server,
            server_status,
            server_details,
            file_tools_connect,
            file_tools_remembered,
            file_tools_preferences,
            file_tools_set_preferences,
            file_tools_agents,
            file_tools_set_agents,
            file_tools_resume,
            file_tools_disconnect,
            file_tools_review,
            file_tools_review_all,
            file_tools_changes,
            file_tools_undo,
            #[cfg(target_os = "macos")]
            file_recovery_list,
            #[cfg(target_os = "macos")]
            file_recovery_batch,
            #[cfg(target_os = "macos")]
            file_recovery_restore,
            #[cfg(target_os = "macos")]
            file_recovery_delete,
            generate,
            cancel_generation,
            temporary_begin,
            temporary_finish,
            import_status,
            temporary_attachment_add,
            temporary_attachment_remove,
            write_export,
            system_prompts_list,
            system_prompts_export,
            system_prompt_save,
            system_prompt_delete,
            system_prompts_batch,
            configurations_export,
            system_prompts_import,
            system_prompts_read_import,
            history_list,
            history_save,
            history_delete,
            history_create,
            history_import_many,
            read_conversation_imports,
            history_branch,
            history_duplicate,
            history_search_text,
            tokenize_text,
            prompt_tokens,
            attachment_add,
            attachment_remove,
            attachment_download,
            read_conversation_import,
            projects_list,
            project_save,
            project_duplicate,
            project_export,
            project_search,
            file_search,
            attachment_search,
            project_file_text,
            project_file_add,
            project_file_remove,
            project_files_remove,
            attachments_remove,
            project_move_chat,
            project_batch,
            project_delete,
            project_undo,
            preferences_read,
            preferences_save
        ])
        .build(context)
        .expect("Could not start Straggler desktop");
    app.run(|handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Ok(runtime) = &handle.state::<Application>().0 {
                let _ = runtime.shutdown();
            }
        }
    });
}

#[tauri::command]
async fn bot_action(
    action: straggler_desktop::file_tools::bots::Action,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        tauri::async_runtime::block_on(runtime.bot_action(action))
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn bot_pick(
    app: tauri::AppHandle,
    directory: bool,
    state: State<'_, Application>,
) -> Result<serde_json::Value> {
    use tauri_plugin_dialog::DialogExt;
    let runtime = runtime(&state)?;
    tauri::async_runtime::spawn_blocking(move || {
        let picker = app.dialog().file();
        let paths = if directory {
            picker.blocking_pick_folder().map(|p| vec![p])
        } else {
            picker.blocking_pick_files()
        };
        let Some(paths) = paths else {
            return Ok(serde_json::Value::Null);
        };
        runtime.bot_pick(
            paths
                .into_iter()
                .map(|p| p.into_path().map_err(|e| e.to_string()))
                .collect::<Result<_>>()?,
            directory,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn bot_import(app: tauri::AppHandle) -> Result<Option<String>> {
    use std::io::Read;
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let Some(file) = app
            .dialog()
            .file()
            .add_filter("Straggler Bot", &["json"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        if !path.is_file() {
            return Err("Choose a bot file.".into());
        }
        let mut text = String::new();
        std::fs::File::open(path)
            .and_then(|f| f.take(65537).read_to_string(&mut text))
            .map_err(|_| "Cannot read bot file.")?;
        if text.len() > 65536 {
            return Err("Bot file too large.".into());
        }
        Ok(Some(text))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn bot_save(
    app: tauri::AppHandle,
    contents: String,
    definition: bool,
    markdown: Option<bool>,
) -> Result<bool> {
    use std::io::Write;
    use tauri_plugin_dialog::DialogExt;
    tauri::async_runtime::spawn_blocking(move || {
        let name = if definition {
            "Straggler Bot.json"
        } else if markdown == Some(true) {
            "Bot results.md"
        } else {
            "Bot results.txt"
        };
        let Some(file) = app.dialog().file().set_file_name(name).blocking_save_file() else {
            return Ok(false);
        };
        let path = file.into_path().map_err(|e| e.to_string())?;
        let mut temp =
            tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing destination.")?)
                .map_err(|e| e.to_string())?;
        temp.write_all(contents.as_bytes())
            .and_then(|_| temp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        temp.persist_noclobber(path).map_err(|e| {
            format!(
                "Choose a new file name. Existing files are protected. {}",
                e.error
            )
        })?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}
