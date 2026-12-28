use super::{
    capabilities,
    environment::Environment,
    model_files::ModelFileKind,
    models, settings, speculation,
    storage::{executable, readable_model, server_path, Paths, Store},
    templates, version,
};
use crate::{
    platform,
    workspace::{Configuration, Device, Settings},
    Result,
};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
};

pub(super) const TEMPLATE_FILE: &str = "--chat-template-file";
pub(super) const MOE_CACHE_FIT: &str = "--moe-cache-fit";
pub(super) const REASONING_BUDGET: &str = "--reasoning-budget";
pub(super) const LAZY_MODE: &str = "--lazy-mode";
pub(super) const ENGRAM_FLAGS: [&str; 2] = ["--shard", "--ple"];

fn engram_flag(help: &str) -> Option<&'static str> {
    ENGRAM_FLAGS
        .into_iter()
        .find(|flag| capabilities::supports(help, flag))
}

#[derive(Default)]
struct Discovery {
    source: Option<(PathBuf, Option<std::time::SystemTime>, u64, bool)>,
    help: String,
    devices: Vec<Device>,
    devices_reported: bool,
    warning: String,
    valid: bool,
    version: Option<version::BackendVersion>,
}

pub struct NativeConfiguration {
    pub store: Store,
    pub model_access: crate::model_access::ModelAccess,
    discovery: Mutex<Discovery>,
    closing: AtomicBool,
}

impl NativeConfiguration {
    pub fn new(environment: Environment) -> Result<Self> {
        let model_access = crate::model_access::ModelAccess::restore(&environment.data);
        Ok(Self {
            store: Store::new(environment)?,
            model_access,
            discovery: Mutex::new(Discovery::default()),
            closing: AtomicBool::new(false),
        })
    }

    pub fn cancel_discovery(&self) -> Result<()> {
        self.closing.store(true, Ordering::Relaxed);
        // The discovery worker owns its probes and reaps them before releasing this lock.
        drop(self.discovery.lock().map_err(|error| error.to_string())?);
        Ok(())
    }

    pub fn is_closing(&self) -> bool {
        self.closing.load(Ordering::Relaxed)
    }

    pub fn server(&self, paths: &Paths) -> Option<PathBuf> {
        if paths.llama.is_empty() {
            self.store.environment.bundled_server.clone()
        } else {
            Some(server_path(&paths.llama))
        }
    }

    pub(crate) fn engram_overridden(&self) -> bool {
        self.store.environment.value("LLAMA_ARG_SHARD").is_some()
    }

    fn budget_overridden(&self) -> bool {
        self.store
            .environment
            .value("LLAMA_ARG_THINK_BUDGET")
            .is_some()
    }

    fn automatic_projector(&self, help: &str) -> bool {
        [
            "LLAMA_ARG_MMPROJ",
            "LLAMA_ARG_MMPROJ_URL",
            "LLAMA_ARG_MMPROJ_AUTO",
        ]
        .iter()
        .all(|name| self.store.environment.value(name).is_none())
            && capabilities::supports(help, "--mmproj")
    }

    fn moe_cache_fit_overridden(&self) -> bool {
        self.store
            .environment
            .value("LLAMA_ARG_MOE_CACHE_FIT")
            .is_some()
    }

    fn lazy_mode_overridden(&self) -> bool {
        self.store
            .environment
            .value("LLAMA_ARG_LAZY_MODE")
            .is_some()
    }

    fn verify_bundled(&self, output: &str) -> Result<()> {
        let manifest = bundled_manifest();
        let commit = manifest["commit"]
            .as_str()
            .ok_or("The bundled backend manifest has no source commit.")?;
        if !commit
            .get(..7)
            .is_some_and(|prefix| output.contains(prefix))
        {
            let remedy = if cfg!(feature = "app-store") {
                "Reinstall Straggler from the App Store."
            } else {
                "Reinstall the application or select an external build."
            };
            return Err(format!(
                "The bundled backend does not report the pinned source commit. {remedy}"
            ));
        }
        Ok(())
    }

    pub fn snapshot(&self, paths: &Paths, settings: Settings) -> Result<Configuration> {
        self.snapshot_with_scan(paths, settings, None)
    }

    pub(crate) fn snapshot_with_scan(
        &self,
        paths: &Paths,
        mut settings: Settings,
        scan: Option<models::Scan>,
    ) -> Result<Configuration> {
        if self.is_closing() {
            return Err("Straggler is closing.".into());
        }
        let scan = match scan {
            Some(scan) => scan,
            None => models::scan(Path::new(&paths.models)).unwrap_or_else(|warning| models::Scan {
                models: Vec::new(),
                warning,
            }),
        };
        let mut warnings = vec![
            paths.warning.clone(),
            self.model_access.warning(),
            scan.warning,
        ];
        if settings.model.is_empty() {
            settings.model = models::default_model_path(&scan.models);
        }
        let server = self.server(paths);
        let metadata = server.as_ref().and_then(|server| server.metadata().ok());
        let source = server.as_ref().map(|path| {
            (
                path.clone(),
                metadata
                    .as_ref()
                    .and_then(|metadata| metadata.modified().ok()),
                metadata.as_ref().map_or(0, |metadata| metadata.len()),
                executable(path),
            )
        });
        let available = server.as_ref().is_some_and(|server| executable(server));
        let mut discovery = self.discovery.lock().map_err(|error| error.to_string())?;
        if source != discovery.source {
            *discovery = Discovery {
                source,
                valid: available,
                ..Discovery::default()
            };
            if let Some(server) = server.as_ref().filter(|_| available) {
                let environment = &self.store.environment;
                match capabilities::probe(environment, server, "--help", &self.closing) {
                    Ok(help) => discovery.help = help,
                    Err(error) => discovery
                        .warning
                        .push_str(&format!("Cannot inspect server options. {error}")),
                }
                if let Ok(output) =
                    capabilities::probe(environment, server, "--list-devices", &self.closing)
                {
                    discovery.devices_reported = output.contains("Available devices:");
                    discovery.devices = capabilities::devices(&output);
                }
                let reported = capabilities::probe(environment, server, "--version", &self.closing);
                match reported {
                    Ok(output) => {
                        discovery.version = version::parse(&output);
                        if paths.llama.is_empty() {
                            if let Err(error) = self.verify_bundled(&output) {
                                discovery.valid = false;
                                discovery.warning.push_str(&format!("\n{error}"));
                            }
                        }
                    }
                    Err(error) => {
                        if paths.llama.is_empty() {
                            discovery.valid = false;
                        }
                        discovery
                            .warning
                            .push_str(&format!("\nCannot read backend version. {error}"));
                    }
                }
            }
        }
        if self.is_closing() {
            return Err("Backend discovery cancelled.".into());
        }
        warnings.push(discovery.warning.clone());
        let port = settings
            .port
            .parse::<u16>()
            .map_err(|error| error.to_string())?;
        let inspected = match platform::inspect_port(port) {
            Ok(inspected) => inspected,
            Err(error) => {
                warnings.push(error);
                platform::Port {
                    occupied: true,
                    listeners: Vec::new(),
                }
            }
        };
        let mut port_status = format!(
            "Port {port}: {}",
            if inspected.occupied { "IN USE" } else { "FREE" }
        );
        if inspected.occupied && inspected.listeners.is_empty() {
            port_status.push_str("\nProcess details unavailable; it cannot be stopped here.");
        }
        for listener in &inspected.listeners {
            port_status.push_str(&format!("\n{}", listener.details));
        }
        let build = if paths.llama.is_empty() && available {
            let mut manifest = bundled_manifest();
            manifest["backend"] = json!("bundled");
            manifest["previous"] = json!("");
            manifest
        } else if !paths.llama.is_empty() {
            let mut build = external_build(Path::new(&paths.llama))
                .unwrap_or_else(|| json!({"backend": "external", "previous": ""}));
            build["releaseDate"] = Value::Null;
            if let Some(version) = &discovery.version {
                build["version"] = json!(version.version);
                build["buildNumber"] = json!(version.build_number);
                build["commit"] = json!(version.commit);
                build["tag"] = json!(format!("b{}", version.build_number));
            }
            build
        } else {
            Value::Null
        };
        warnings.retain(|message| !message.is_empty());
        Ok(Configuration {
            llama_dir: paths.llama.clone(),
            models_dir: paths.models.clone(),
            server_available: available && discovery.valid,
            bundled_available: self
                .store
                .environment
                .bundled_server
                .as_ref()
                .is_some_and(|server| executable(server)),
            app_store: cfg!(feature = "app-store"),
            bash_runtime_available: crate::file_tools::bash::available(),
            file_tool_minimum_context: Some(crate::file_tools::profile::MIN_CONTEXT),
            file_recovery_available: cfg!(target_os = "macos"),
            port,
            port_status,
            warning: warnings.join("\n").trim().into(),
            generation_preset: settings.generation_preset(),
            settings,
            model_defaults: Default::default(),
            model_overrides: Default::default(),
            models: scan.models,
            devices: discovery.devices.clone(),
            listeners: inspected.listeners,
            memory: json!({"availableRamMiB": platform::available_memory(), "unified": cfg!(all(target_os = "macos", target_arch = "aarch64")), "devices": capabilities::device_memory(&discovery.devices)}),
            build,
            profiles: self.store.profiles()?,
            capabilities: {
                let mut capabilities = capabilities::summary(&discovery.help, &discovery.devices);
                capabilities["moeCacheFit"] =
                    json!(capabilities::supports(&discovery.help, MOE_CACHE_FIT));
                capabilities["moeCacheFitOverride"] = json!(self.moe_cache_fit_overridden());
                capabilities["lazyMode"] =
                    json!(capabilities::supports(&discovery.help, LAZY_MODE));
                capabilities["lazyModeOverride"] = json!(self.lazy_mode_overridden());
                capabilities["engramFile"] = json!(engram_flag(&discovery.help).is_some());
                capabilities["engramOverride"] = json!(self.engram_overridden());
                capabilities["reasoningBudget"] =
                    json!(capabilities::supports(&discovery.help, REASONING_BUDGET));
                capabilities["reasoningBudgetOverride"] = json!(self.budget_overridden());
                capabilities["chatTemplateFile"] = json!(
                    capabilities::supports(&discovery.help, "--jinja")
                        && capabilities::supports(&discovery.help, TEMPLATE_FILE)
                );
                let draft_file = speculation::file_flag(&discovery.help).is_some();
                capabilities["projector"] = json!(self.automatic_projector(&discovery.help));
                capabilities["mtp"] = json!(speculation::supported(&discovery.help, "draft-mtp"));
                capabilities["mtpFile"] = json!(draft_file);
                capabilities["dspark"] =
                    json!(draft_file && speculation::supported(&discovery.help, "draft-dspark"));
                capabilities["templateOverride"] =
                    json!(templates::native_override(&self.store.environment));
                capabilities["mtpOverride"] =
                    json!(speculation::native_override(&self.store.environment));
                capabilities
            },
            presets: settings::presets(),
            current_profile: None,
            default_chat: None,
            modified: false,
            restart_required: false,
            saved_settings: None,
        })
    }

    pub(crate) fn embedding_launch(
        &self,
        paths: &Paths,
        model: &str,
        device: &str,
        port: u16,
    ) -> Result<(PathBuf, Vec<String>)> {
        let server = self
            .server(paths)
            .filter(|p| executable(p))
            .ok_or("Select a working llama-server first.")?;
        if !readable_model(model)
            || !self
                .model_access
                .permits(&Path::new(model).canonicalize().map_err(|e| e.to_string())?)
        {
            return Err("Select an accessible local GGUF.".into());
        }
        let discovery = self.discovery.lock().map_err(|e| e.to_string())?;
        if !discovery.valid {
            return Err(discovery.warning.clone());
        }
        let supported = |flag: &str| capabilities::supports(&discovery.help, flag);
        let embedding = if supported("--embeddings") {
            "--embeddings"
        } else {
            "--embedding"
        };
        let headless = if supported("--no-webui") {
            "--no-webui"
        } else {
            "--no-ui"
        };
        for flag in [
            embedding,
            headless,
            "--api-key",
            "--host",
            "--port",
            "--model",
            "--device",
            "--gpu-layers",
            "--log-disable",
        ] {
            if !supported(flag) {
                return Err(format!(
                    "This backend does not advertise {flag} for private embedding search."
                ));
            }
        }
        let cpu = device == "CPU";
        if !cpu && !discovery.devices.iter().any(|d| d.name == device) {
            return Err("Select an available embedding device.".into());
        }
        let port = port.to_string();
        Ok((
            server,
            [
                embedding,
                headless,
                "--host",
                "127.0.0.1",
                "--port",
                &port,
                "--model",
                model,
                "--device",
                if cpu { "none" } else { device },
                "--gpu-layers",
                if cpu { "0" } else { "999" },
                "--log-disable",
            ]
            .map(str::to_owned)
            .to_vec(),
        ))
    }

    pub fn launch(&self, paths: &Paths, settings: &Settings) -> Result<(PathBuf, Vec<String>)> {
        let model = Path::new(&settings.model)
            .canonicalize()
            .unwrap_or_default();
        if !self.model_access.permits(&model) {
            return Err(
                "Choose the model's folder in Settings to grant access before launching.".into(),
            );
        }
        let server = self.server(paths).filter(|server| executable(server))
            .ok_or(if cfg!(feature = "app-store") {
                "The bundled llama-server is missing. Reinstall Straggler from the App Store."
            } else {
                "llama-server not found. Select an existing build in Folders, or install a Straggler package with its bundled backend."
            })?;
        if !readable_model(&settings.model) {
            return Err(format!(
                "GGUF model missing or unreadable: {}",
                settings.model
            ));
        }
        let discovery = self.discovery.lock().map_err(|error| error.to_string())?;
        if !discovery.valid {
            return Err(discovery.warning.clone());
        }
        let mut args = capabilities::arguments(
            settings,
            &discovery.help,
            discovery
                .devices_reported
                .then_some(discovery.devices.as_slice()),
            &self.store.environment,
        )?;
        if settings.ssd_offload == "on" && !self.moe_cache_fit_overridden() {
            if !capabilities::supports(&discovery.help, MOE_CACHE_FIT) {
                return Err(settings::field_error("ssd_offload", "This llama-server does not advertise --moe-cache-fit. Turn off SSD offload or select a supported build."));
            }
            args.push(MOE_CACHE_FIT.into());
        }
        if settings.reasoning_budget != "auto"
            && !self.budget_overridden()
            && capabilities::supports(&discovery.help, REASONING_BUDGET)
        {
            args.extend([REASONING_BUDGET.into(), settings.reasoning_budget.clone()]);
        }
        if settings.engram_loading != "auto" && !self.lazy_mode_overridden() {
            if !capabilities::supports(&discovery.help, LAZY_MODE) {
                return Err(settings::field_error("engram_loading", "This llama-server does not advertise --lazy-mode. Set Engram loading to Auto or choose a supported build."));
            }
            args.extend([LAZY_MODE.into(), settings.engram_loading.clone()]);
        }
        if !settings.engram_file.is_empty() && !self.engram_overridden() {
            let flag = engram_flag(&discovery.help).ok_or_else(|| {
                settings::field_error("engram_file", "This llama-server does not advertise an Engram file option. Clear the selection or choose a supported build.")
            })?;
            let path = Path::new(&settings.engram_file)
                .canonicalize()
                .map_err(|error| {
                    settings::field_error(
                        "engram_file",
                        &format!("Cannot resolve the Engram file: {error}"),
                    )
                })?;
            if !self.model_access.permits(&path) {
                return Err(settings::field_error(
                    "engram_file",
                    "Choose the Engram file again in Settings to grant access before launching.",
                ));
            }
            ModelFileKind::Engram
                .validate(&path)
                .map_err(|error| settings::field_error("engram_file", &error))?;
            let path = path.to_str().ok_or_else(|| {
                settings::field_error("engram_file", "The Engram file path must be valid UTF-8.")
            })?;
            // llama.cpp parses a CSV list. Encode the selected path as a single field.
            let argument = if path.contains([',', '"']) || path.trim_end() != path {
                format!("\"{}\"", path.replace('"', "\"\""))
            } else {
                path.into()
            };
            args.extend([flag.into(), argument]);
        }
        if let Some(template) = templates::launch_file(
            &settings.chat_template_file,
            &discovery.help,
            &self.store.environment,
        )? {
            let resolved = template.canonicalize().map_err(|error| {
                format!(
                    "Cannot resolve chat template {}: {error}",
                    template.display()
                )
            })?;
            if !self.model_access.permits(&resolved) {
                return Err(
                    "Choose the chat template again in Settings to grant access before launching."
                        .into(),
                );
            }
            args.extend([
                TEMPLATE_FILE.into(),
                template
                    .to_str()
                    .ok_or("The chat template path must be valid UTF-8.")?
                    .into(),
            ]);
        }
        if self.automatic_projector(&discovery.help) {
            if let Some(projector) = super::models::projector_candidate(&model) {
                let resolved = Path::new(&projector)
                    .canonicalize()
                    .map_err(|error| format!("Cannot resolve image projector: {error}"))?;
                if !self.model_access.permits(&resolved) {
                    return Err("Choose the projector’s folder in Settings to grant access before launching.".into());
                }
                args.extend(["--mmproj".into(), projector]);
            }
        }
        let (speculative_arguments, draft) =
            speculation::launch_options(settings, &discovery.help, &self.store.environment)?;
        if let Some(draft) = draft {
            let path = draft
                .canonicalize()
                .map_err(|error| format!("Cannot resolve draft model file: {error}"))?;
            if !self.model_access.permits(&path) {
                return Err(
                    "Choose the draft model file again in Settings to grant access before launching."
                        .into(),
                );
            }
        }
        args.extend(speculative_arguments);
        platform::require_available_port(
            settings
                .port
                .parse::<u16>()
                .map_err(|error| error.to_string())?,
        )?;
        Ok((server, args))
    }

    pub fn temporary_arguments(&self) -> Result<Vec<String>> {
        let discovery = self.discovery.lock().map_err(|error| error.to_string())?;
        for flag in ["--slots", "--cache-ram", "--log-disable"] {
            if !capabilities::supports(&discovery.help, flag) {
                return Err(format!("Temporary chat requires a backend advertising {flag}. Select a supported build in Settings."));
            }
        }
        // cache_prompt:false alone cannot prevent the pinned server's idle-slot RAM cache.
        Ok(vec![
            "--slots".into(),
            "--cache-ram".into(),
            "0".into(),
            "--log-disable".into(),
        ])
    }

    pub fn browse(&self, location: &str, hidden: bool) -> Result<Value> {
        let home = &self.store.environment.home;
        let location = match location {
            "" | "~" => home.clone(),
            value if value.starts_with("~/") => home.join(&value[2..]),
            value => PathBuf::from(value),
        };
        let location = location
            .canonicalize()
            .map_err(|error| format!("Choose a readable directory: {error}"))?;
        let mut directories = Vec::new();
        for entry in
            fs::read_dir(&location).map_err(|error| format!("Cannot browse directory: {error}"))?
        {
            let entry = entry.map_err(|error| error.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.path().is_dir() && (hidden || !name.starts_with('.')) {
                directories.push(json!({"name": name, "path": entry.path()}));
            }
        }
        directories.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));
        Ok(
            json!({"path": location, "parent": location.parent().unwrap_or(&location), "directories": directories}),
        )
    }
}

pub fn bundled_manifest() -> Value {
    serde_json::from_str(include_str!("../../../packaging/llama-runtime.json"))
        .expect("The checked-in backend manifest must be valid JSON")
}

fn external_build(root: &Path) -> Option<Value> {
    let content = match fs::read_to_string(root.join("straggler-build.conf")) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::read_to_string(root.join("mir-build.conf")).ok()?
        }
        result => result.ok()?,
    };
    let mut fields = serde_json::Map::new();
    for line in content.lines() {
        let (name, value) = line.split_once('=')?;
        if !matches!(name, "format" | "tag" | "commit" | "backend" | "previous")
            || fields.insert(name.into(), json!(value)).is_some()
        {
            return None;
        }
    }
    if fields.get("format")? != "1" {
        return None;
    }
    Some(Value::Object(fields))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_metadata_accepts_the_legacy_name_and_prefers_the_new_name() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        fs::write(root.join("mir-build.conf"), "format=1\ntag=old\n").unwrap();
        assert_eq!(external_build(root).unwrap()["tag"], "old");
        fs::write(root.join("straggler-build.conf"), "format=1\ntag=new\n").unwrap();
        assert_eq!(external_build(root).unwrap()["tag"], "new");
        fs::write(root.join("straggler-build.conf"), "invalid").unwrap();
        assert!(external_build(root).is_none());
    }
}
