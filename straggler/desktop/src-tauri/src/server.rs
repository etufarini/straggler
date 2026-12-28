use crate::{
    configuration::last_launch::Snapshot, workspace::configuration_paths, Configuration, Result,
    Runtime, Server, Settings, Status,
};
#[cfg(target_os = "linux")]
use crate::{diagnostics::MemoryStop, platform::memory};
use std::{
    collections::VecDeque,
    io::{BufRead, BufReader},
    os::unix::process::CommandExt,
    process::Stdio,
    sync::{Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

impl Runtime {
    pub fn start(&self, model: String) -> Result<()> {
        let config = self.inspect()?;
        let settings = if model == config.settings.model {
            config.settings.clone().validated()?
        } else {
            let workspace = self.workspace.lock().map_err(|error| error.to_string())?;
            workspace
                .layers
                .as_ref()
                .ok_or("Load settings before starting the server.")?
                .resolve(&config.settings, &model)?
        };
        self.spawn_server(&config, settings, None)
    }

    pub fn start_last(&self, revision: &str) -> Result<Configuration> {
        self.inspect()?;
        let mut workspace = self.workspace.lock().map_err(|e| e.to_string())?;
        let mut config = workspace
            .configuration
            .clone()
            .ok_or("Load settings first.")?;
        let snapshot = self
            .server
            .lock()
            .map_err(|e| e.to_string())?
            .last
            .get(&self.native.store, revision)?;
        let settings = snapshot.restore(self, &mut config)?;
        self.spawn_server(&config, settings, Some(snapshot))?;
        // Restore only the session overlay. Newer launch settings stay saved.
        workspace.profile = config.current_profile.clone();
        workspace.saved = config.saved_settings.clone();
        workspace.configuration = Some(config.clone());
        Ok(config)
    }

    fn spawn_server(
        &self,
        config: &Configuration,
        settings: Settings,
        replay: Option<Snapshot>,
    ) -> Result<()> {
        let paths = configuration_paths(config);
        let model = settings.model.clone();
        if settings.engram_file.is_empty()
            && !self.native.engram_overridden()
            && config
                .models
                .iter()
                .any(|entry| entry.path == model && entry.missing_shard)
        {
            return Err(crate::configuration::settings::field_error(
                "engram_file",
                "One GGUF part is missing. Restore it, or select an alternative Engram file if the missing part contains only the Engram table.",
            ));
        }
        let (executable, mut arguments) = self.native.launch(&paths, &settings)?;
        let temporary = self.temporary.lock().map_err(|e| e.to_string())?.is_some();
        if temporary && replay.is_some() {
            return Err("Leave temporary chat before restoring the last launch.".into());
        }
        let pending = (!temporary).then(|| {
            replay.unwrap_or_else(|| Snapshot::capture(&self.native.store, config, &settings))
        });
        if temporary {
            arguments.extend(self.native.temporary_arguments()?);
        }
        self.spawn_owned(
            &self.server,
            settings,
            (executable, arguments),
            pending,
            temporary,
            None,
        )?;
        let resume_model = model;
        if let Some(chat) = self.temporary.lock().map_err(|e| e.to_string())?.as_mut() {
            chat.slot = None;
            chat.ending = false;
            chat.resume_model = Some(resume_model);
        }
        self.cloud.clear_active()?;
        Ok(())
    }

    pub(crate) fn spawn_owned(
        &self,
        server: &Arc<Mutex<Server>>,
        settings: Settings,
        launch: (std::path::PathBuf, Vec<String>),
        pending: Option<Snapshot>,
        temporary: bool,
        key: Option<&str>,
    ) -> Result<()> {
        let (executable, arguments) = launch;
        let model = settings.model.clone();
        let mut state = server.lock().map_err(|e| e.to_string())?;
        refresh_child(&mut state)?;
        if state.child.is_some() || state.phase == "stopping" {
            return Err("Stop the current server before loading another model.".into());
        }
        if self.native.is_closing() {
            return Err("Straggler is closing.".into());
        }
        let run = Uuid::new_v4();
        let command = || {
            let mut command = self.native.store.environment.command(&executable);
            if let Some(token) = key {
                let inherited = command
                    .get_envs()
                    .filter(|(k, _)| k.as_encoded_bytes().starts_with(b"LLAMA_"))
                    .map(|(k, _)| k.to_owned())
                    .collect::<Vec<_>>();
                for k in inherited {
                    command.env_remove(k);
                }
                command.env("LLAMA_API_KEY", token);
            }
            command
                .args(&arguments)
                .process_group(0)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            command
        };
        #[cfg(target_os = "linux")]
        let (mut child, memory_scope) = memory::spawn(
            run,
            settings
                .port
                .parse::<u16>()
                .map_err(|error| error.to_string())?,
            command,
        )?;
        #[cfg(not(target_os = "linux"))]
        let mut child = command()
            .spawn()
            .map_err(|error| format!("Cannot start llama.cpp: {error}"))?;
        #[cfg(target_os = "linux")]
        let mut pressure = memory::Pressure::default();
        #[cfg(target_os = "linux")]
        let memory_protection = memory::Protection {
            limit_mib: memory_scope.as_ref().and_then(memory::Scope::limit_mib),
            monitoring: pressure.sample(Instant::now()).0,
        };
        let stdout = child.stdout.take().ok_or("Server output is unavailable.")?;
        let stderr = child.stderr.take().ok_or("Server log is unavailable.")?;
        let url = format!("http://127.0.0.1:{}", settings.port);

        let mut last = std::mem::take(&mut state.last);
        last.pending = pending;
        *state = Server {
            last,
            child: Some(child),
            #[cfg(target_os = "linux")]
            memory_scope,
            #[cfg(target_os = "linux")]
            memory_protection: Some(memory_protection),
            settings: Some(settings),
            run,
            phase: "loading".into(),
            model: Some(model),
            url: Some(url),
            logs: VecDeque::new(),
            error: None,
            diagnostics: crate::diagnostics::Diagnostics::default(),
            temporary,
            prompt_count: None,
            jinja: arguments.iter().any(|argument| argument == "--jinja"),
        };
        #[cfg(target_os = "linux")]
        if watch_memory(server, run, pressure).is_err() {
            state.memory_protection = Some(memory::Protection {
                monitoring: false,
                ..memory_protection
            });
        }
        drop(state);
        read_log(server.clone(), run, stdout);
        read_log(server.clone(), run, stderr);
        Ok(())
    }
    pub async fn status(&self) -> Result<Status> {
        let (run, url) = {
            let mut state = self.server.lock().map_err(|e| e.to_string())?;
            refresh_child(&mut state)?;
            (
                state.run,
                if state.diagnostics.issue.is_none()
                    && matches!(state.phase.as_str(), "loading" | "ready")
                {
                    state.url.clone()
                } else {
                    None
                },
            )
        };
        if let Some(url) = url {
            let ready = self
                .client
                .get(format!("{url}/health"))
                .timeout(Duration::from_secs(2))
                .send()
                .await
                .map(|r| r.status().is_success())
                .unwrap_or(false);
            let mut state = self.server.lock().map_err(|e| e.to_string())?;
            refresh_child(&mut state)?;
            if state.run == run
                && state.diagnostics.issue.is_none()
                && matches!(state.phase.as_str(), "loading" | "ready")
            {
                if ready {
                    state.last.ready(&self.native.store);
                }
                state.phase = if ready { "ready" } else { "loading" }.into();
            }
        }
        let state = self.server.lock().map_err(|e| e.to_string())?;
        Ok(Status {
            last_launch: state.last.summary.clone(),
            last_launch_warning: state.last.warning.clone(),
            run_id: state.run,
            phase: if state.diagnostics.issue.is_some()
                && matches!(state.phase.as_str(), "loading" | "ready")
            {
                "needs-restart".into()
            } else {
                state.phase.clone()
            },
            model: state.model.clone(),
            url: state.url.clone(),
            logs: state.logs.iter().cloned().collect(),
            error: state.error.clone(),
            running_settings: state.settings.clone(),
            issue: state.diagnostics.issue.clone(),
            #[cfg(target_os = "linux")]
            memory_protection: state.memory_protection,
        })
    }

    pub fn stop(&self) -> Result<()> {
        self.bots.interrupt(true);
        if let Some((_, token)) = self
            .active
            .lock()
            .map_err(|e| e.to_string())?
            .current
            .as_ref()
        {
            token.cancel();
        }
        Self::stop_owned(&self.server)
    }
    pub(crate) fn stop_owned(server: &Arc<Mutex<Server>>) -> Result<()> {
        let mut child = {
            let mut state = server.lock().map_err(|e| e.to_string())?;
            refresh_child(&mut state)?;
            if state.phase == "stopping" {
                return Err("Server shutdown is already in progress.".into());
            }
            let Some(child) = state.child.take() else {
                return Ok(());
            };
            state.phase = "stopping".into();
            child
        };
        let signal = signal_child(&child);
        let deadline = Instant::now() + Duration::from_secs(5);
        let result = loop {
            match child.try_wait() {
                Ok(Some(_)) => break Ok(()),
                Err(e) => break Err(format!("Cannot inspect server shutdown: {e}")),
                Ok(None) => {
                    if let Err(error) = &signal {
                        break Err(format!("Cannot stop the server: {error}"));
                    }
                    if Instant::now() >= deadline {
                        break Err("The server has not stopped after SIGTERM. It is still supervised; retry Stop server. No force signal was sent.".into());
                    }
                    thread::sleep(Duration::from_millis(50));
                }
            }
        };
        let mut state = server.lock().map_err(|e| e.to_string())?;
        if result.is_ok() {
            #[cfg(target_os = "linux")]
            clear_memory_protection(&mut state);
            state.phase = "stopped".into();
            state.settings = None;
            state.url = None;
        } else {
            state.child = Some(child);
            state.phase = "loading".into();
        }
        result
    }
}

fn signal_child(child: &std::process::Child) -> std::io::Result<()> {
    // An unreaped owned child keeps this PID reserved. Its separate process
    // group belongs to this supervised server alone.
    if unsafe { libc::kill(-(child.id() as i32), libc::SIGTERM) } != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn clear_memory_protection(state: &mut Server) {
    state.memory_scope = None;
    state.memory_protection = None;
}

#[cfg(target_os = "linux")]
fn watch_memory(
    server: &Arc<Mutex<Server>>,
    run: Uuid,
    mut pressure: memory::Pressure,
) -> std::io::Result<()> {
    let owner = Arc::downgrade(server);
    thread::Builder::new().spawn(move || {
        let mut signaled = false;
        let stopped_scope = loop {
            let (monitoring, stop) = pressure.sample(Instant::now());
            {
                let Some(server) = owner.upgrade() else {
                    return;
                };
                let Ok(mut state) = server.lock() else { return };
                if !memory_tick(&mut state, run, monitoring, stop, &mut signaled) {
                    if state.run != run {
                        return;
                    }
                    let scope = state.memory_scope.take();
                    if state.phase != "error" || memory_limit_recorded(&state) {
                        return;
                    }
                    break scope;
                }
            }
            thread::sleep(memory::SAMPLE_INTERVAL);
        };
        // Query systemd away from the server lock. A new run can already be
        // starting while the previous scope publishes its final result.
        if stopped_scope.is_none_or(|scope| scope.ended_with_oom() != Some(true)) {
            return;
        }
        let Some(server) = owner.upgrade() else {
            return;
        };
        let Ok(mut state) = server.lock() else { return };
        if state.run == run && !memory_limit_recorded(&state) {
            state.diagnostics.memory_stop(MemoryStop::ScopeOom);
        }
    })?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn memory_limit_recorded(state: &Server) -> bool {
    state
        .diagnostics
        .issue
        .as_ref()
        .is_some_and(|issue| matches!(issue.memory_stop, Some(MemoryStop::Limit)))
}

#[cfg(target_os = "linux")]
fn memory_tick(
    state: &mut Server,
    run: Uuid,
    monitoring: bool,
    stop: bool,
    signaled: &mut bool,
) -> bool {
    if state.run != run {
        return false;
    }
    if state.phase == "stopping" {
        return true;
    }
    if refresh_child(state).is_err() {
        return true;
    }
    let Some(child) = state.child.as_ref() else {
        return false;
    };
    state.memory_protection = Some(memory::Protection {
        limit_mib: state
            .memory_scope
            .as_ref()
            .and_then(memory::Scope::limit_mib),
        monitoring,
    });
    if stop && !*signaled && signal_child(child).is_ok() {
        state.diagnostics.memory_stop(MemoryStop::Pressure);
        *signaled = true;
    }
    true
}

pub(crate) fn refresh_child(state: &mut Server) -> Result<()> {
    if let Some(child) = &mut state.child {
        if let Some(exit) = child.try_wait().map_err(|e| e.to_string())? {
            #[cfg(target_os = "linux")]
            {
                if !exit.success()
                    && state
                        .memory_scope
                        .as_mut()
                        .is_some_and(memory::Scope::reached_oom_limit)
                {
                    state.diagnostics.memory_stop(MemoryStop::Limit);
                }
                state.memory_protection = None;
            }
            state.child = None;
            state.settings = None;
            state.url = None;
            state.phase = if exit.success() { "stopped" } else { "error" }.into();
            if !exit.success() {
                let error = format!("llama.cpp exited ({exit}). Check the server log.");
                state.diagnostics.process_failed(&error);
                state.error = Some(error);
            }
        }
    }
    Ok(())
}

fn read_log(server: Arc<Mutex<Server>>, run: Uuid, pipe: impl std::io::Read + Send + 'static) {
    thread::spawn(move || {
        // read_until bounds retained log lines, including output without newlines.
        let mut reader = BufReader::new(pipe);
        loop {
            let mut bytes = Vec::new();
            let result = std::io::Read::take(&mut reader, 16384).read_until(b'\n', &mut bytes);
            if matches!(result, Ok(0) | Err(_)) {
                break;
            }
            let line = String::from_utf8_lossy(&bytes).trim_end().to_owned();
            let Ok(mut state) = server.lock() else {
                break;
            };
            if state.run != run {
                break;
            }
            if state.temporary {
                // An external backend may ignore log flags. Never retain its raw private output.
                continue;
            }
            if state.logs.len() == 300 {
                state.logs.pop_front();
            }
            state.diagnostics.observe_log(&line);
            state.logs.push_back(line);
        }
    });
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::{os::unix::process::ExitStatusExt, process::Command};

    #[test]
    fn memory_pressure_only_stops_the_matching_run_and_notifies_its_stream() {
        let run = Uuid::new_v4();
        let child = Command::new("sleep")
            .arg("30")
            .process_group(0)
            .spawn()
            .unwrap();
        let mut state = Server {
            last: Default::default(),
            child: Some(child),
            memory_scope: None,
            memory_protection: None,
            settings: None,
            run,
            phase: "ready".into(),
            model: None,
            url: None,
            logs: VecDeque::new(),
            error: None,
            diagnostics: crate::diagnostics::Diagnostics::default(),
            temporary: false,
            prompt_count: None,
            jinja: false,
        };
        let mut signaled = false;
        assert!(!memory_tick(
            &mut state,
            Uuid::new_v4(),
            true,
            true,
            &mut signaled
        ));
        assert!(!state.diagnostics.failed.is_cancelled());
        assert!(memory_tick(&mut state, run, true, false, &mut signaled));
        assert!(!signaled);
        assert!(memory_tick(&mut state, run, true, true, &mut signaled));
        assert!(signaled);
        assert!(state.diagnostics.failed.is_cancelled());
        assert!(matches!(
            state.diagnostics.issue.unwrap().memory_stop,
            Some(MemoryStop::Pressure)
        ));
        assert_eq!(
            state.child.unwrap().wait().unwrap().signal(),
            Some(libc::SIGTERM)
        );
    }
}
