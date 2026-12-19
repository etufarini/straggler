use crate::Result;
use std::{collections::BTreeMap, ffi::OsString, path::PathBuf, process::Command};

#[derive(Clone)]
pub struct Environment {
    pub variables: BTreeMap<OsString, OsString>,
    pub home: PathBuf,
    pub config: PathBuf,
    pub data: PathBuf,
    pub bundled_server: Option<PathBuf>,
}

impl Environment {
    pub fn capture(bundled_server: Option<PathBuf>) -> Result<Self> {
        let variables = std::env::vars_os().collect();
        #[cfg(all(feature = "app-store", target_os = "macos"))]
        let variables = {
            let mut variables: BTreeMap<OsString, OsString> = variables;
            let home = PathBuf::from(objc2_foundation::NSHomeDirectory().to_string());
            #[cfg(all(feature = "native-tests", debug_assertions))]
            let home = match std::env::var("STRAGGLER_STORE_TEST_SESSION") {
                Ok(session) => {
                    let session = uuid::Uuid::parse_str(&session)
                        .map_err(|_| "Invalid Store test session identifier.")?;
                    home.join(".straggler-tests").join(session.to_string())
                }
                Err(_) => home,
            };
            variables.insert("HOME".into(), home.clone().into_os_string());
            variables.insert(
                "XDG_CONFIG_HOME".into(),
                home.join(".config").into_os_string(),
            );
            variables.insert(
                "XDG_DATA_HOME".into(),
                home.join(".local/share").into_os_string(),
            );
            variables
        };
        Self::from_variables(variables, bundled_server)
    }

    pub fn from_variables(
        variables: BTreeMap<OsString, OsString>,
        bundled_server: Option<PathBuf>,
    ) -> Result<Self> {
        let home = variables
            .get(&OsString::from("HOME"))
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .ok_or("HOME must be configured.")?;
        let root = |key: &str, default: PathBuf| {
            variables
                .get(&OsString::from(key))
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
                .unwrap_or(default)
        };
        let config = storage_directory(root("XDG_CONFIG_HOME", home.join(".config")))?;
        let data = storage_directory(root("XDG_DATA_HOME", home.join(".local/share")))?;
        if !home.is_absolute() || !config.is_absolute() || !data.is_absolute() {
            return Err("Home, configuration and data directories must be absolute.".into());
        }
        Ok(Self {
            home,
            config,
            data,
            variables,
            bundled_server,
        })
    }

    pub fn value(&self, name: &str) -> Option<String> {
        self.variables
            .get(&OsString::from(name))
            .map(|value| value.to_string_lossy().into_owned())
    }

    pub fn control(&self, name: &str, fallback: String) -> String {
        self.value(&format!("STRAGGLER_{name}"))
            .or_else(|| self.value(&format!("MIR_{name}")))
            .unwrap_or(fallback)
    }

    pub fn command(&self, program: impl AsRef<std::ffi::OsStr>) -> Command {
        let mut command = Command::new(program);
        command.env_clear().envs(&self.variables);
        #[cfg(target_os = "linux")]
        self.external_backend_libraries(&mut command);
        command
    }

    #[cfg(target_os = "linux")]
    fn external_backend_libraries(&self, command: &mut Command) {
        use std::{os::unix::fs::PermissionsExt, path::Path};

        // Some external builds omit the runpath to their sibling server library.
        // Apply the same lookup to probes and launch, never to the desktop process.
        let server = Path::new(command.get_program());
        if self.bundled_server.as_deref() == Some(server)
            || server.file_name().is_none_or(|name| name != "llama-server")
            || !server.is_absolute()
        {
            return;
        }
        let Ok(resolved) = server.canonicalize() else {
            return;
        };
        let Some(bin) = resolved.parent() else { return };
        // The loader interprets separators and dynamic tokens even without a shell.
        if bin
            .as_os_str()
            .as_encoded_bytes()
            .iter()
            .any(|b| matches!(b, b':' | b';' | b'$'))
            || !bin
                .metadata()
                .is_ok_and(|m| m.permissions().mode() & 0o002 == 0)
            || !bin.join("libllama-server-impl.so").is_file()
        {
            return;
        }
        let mut paths = bin.as_os_str().to_owned();
        if let Some(previous) = self
            .variables
            .get(std::ffi::OsStr::new("LD_LIBRARY_PATH"))
            .filter(|v| !v.is_empty())
        {
            paths.push(":");
            paths.push(previous);
        }
        command.env("LD_LIBRARY_PATH", paths);
    }
}

fn storage_directory(root: PathBuf) -> Result<PathBuf> {
    let current = root.join("straggler");
    let legacy = root.join("mir.cpp");
    // Reuse existing storage, including its session lock, without copying or merging it.
    for directory in [&current, &legacy] {
        match directory.symlink_metadata() {
            Ok(_) => return Ok(directory.clone()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!(
                    "Cannot inspect application storage {}: {error}",
                    directory.display()
                ));
            }
        }
    }
    Ok(current)
}
