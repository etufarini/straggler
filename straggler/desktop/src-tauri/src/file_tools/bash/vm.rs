use crate::Result;
use serde_json::Value;
use std::{
    io::{ErrorKind, Read, Write},
    os::fd::AsRawFd,
    path::PathBuf,
    process::{Child, Command, Stdio},
    time::{Duration, Instant},
};
use tokio_util::sync::CancellationToken;

const UNAVAILABLE: &str = "The isolated Bash runtime is unavailable. Check the installed guest and virtualization permissions.";
const BROKEN: &str = "The isolated Bash session stopped unexpectedly.";
const MAX_FRAME: usize = 16 * 1024 * 1024;

pub(super) struct Machine {
    child: Child,
    remaining: Duration,
}

impl Drop for Machine {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn resources() -> Result<PathBuf> {
    if cfg!(debug_assertions) {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../packaging/generated/bash"));
    }
    let exe = std::env::current_exe().map_err(|_| UNAVAILABLE)?;
    let parent = exe.parent().ok_or(UNAVAILABLE)?;
    #[cfg(target_os = "macos")]
    return Ok(parent.join("../Resources/bash"));
    #[cfg(target_os = "linux")]
    return Ok(parent.join("../lib/straggler/bash"));
}

pub(crate) fn available() -> bool {
    #[cfg(target_os = "linux")]
    if std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .open("/dev/kvm")
        .is_err()
    {
        return false;
    }
    launcher().is_ok_and(|cmd| std::path::Path::new(cmd.get_program()).is_file())
}

fn launcher() -> Result<Command> {
    let dir = resources()?;
    let kernel = dir.join("kernel");
    let initrd = dir.join("initrd.gz");
    if !kernel.is_file() || !initrd.is_file() || cfg!(feature = "app-store") {
        return Err(UNAVAILABLE.into());
    }
    #[cfg(target_os = "macos")]
    let mut command = {
        let runner = if cfg!(debug_assertions) {
            dir.join("runner")
        } else {
            dir.join("../../MacOS/straggler-bash")
        };
        let mut cmd = Command::new(runner);
        cmd.arg(kernel).arg(initrd);
        cmd
    };
    #[cfg(target_os = "linux")]
    let mut command = {
        use std::os::unix::process::CommandExt;
        let mut cmd = Command::new("/usr/bin/qemu-system-x86_64");
        cmd.args([
            "-no-user-config",
            "-nodefaults",
            "-machine",
            "microvm,accel=kvm",
            "-cpu",
            "host",
            "-m",
            "1024",
            "-smp",
            "2",
            "-display",
            "none",
            "-monitor",
            "none",
            "-nic",
            "none",
            "-serial",
            "stdio",
            "-no-reboot",
            "-sandbox",
            "on,obsolete=deny,elevateprivileges=deny,spawn=deny,resourcecontrol=deny",
            "-append",
            "console=ttyS0,115200 quiet panic=-1",
            "-kernel",
        ])
        .arg(kernel)
        .arg("-initrd")
        .arg(initrd);
        let parent = std::process::id();
        // Only async-signal-safe syscalls between fork and exec.
        unsafe {
            cmd.pre_exec(move || {
                if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL) != 0
                    || libc::getppid() as u32 != parent
                {
                    return Err(std::io::Error::from(ErrorKind::Interrupted));
                }
                Ok(())
            });
        }
        cmd
    };
    command
        .env_clear()
        .current_dir("/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    Ok(command)
}

impl Machine {
    pub fn start(snapshot: Value, cancel: &CancellationToken) -> Result<Self> {
        let mut vm = Self {
            child: launcher()?.spawn().map_err(|_| UNAVAILABLE)?,
            remaining: Duration::from_secs(300),
        };
        let input = vm.child.stdin.as_ref().unwrap();
        let output = vm.child.stdout.as_ref().unwrap();
        for fd in [input.as_raw_fd(), output.as_raw_fd()] {
            // The supervisor must remain cancellable even if a guest stops draining its console.
            if unsafe { libc::fcntl(fd, libc::F_SETFL, libc::O_NONBLOCK) } == -1 {
                return Err(UNAVAILABLE.into());
            }
        }
        for request in [None, Some(snapshot)] {
            if vm.exchange(request, cancel)?["ready"] != true {
                return Err(UNAVAILABLE.into());
            }
        }
        Ok(vm)
    }

    pub fn exchange(
        &mut self,
        request: Option<Value>,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let start = Instant::now();
        let deadline = start + self.remaining.min(Duration::from_secs(40));
        let mut data = request
            .map(|value| value.to_string().into_bytes())
            .unwrap_or_default();
        if !data.is_empty() {
            data.push(b'\n');
        }
        let mut pending = data.as_slice();
        let mut frame = Vec::new();
        let mut buf = [0; 16384];
        loop {
            if cancel.is_cancelled() {
                return Err("Bash was cancelled.".into());
            }
            if Instant::now() >= deadline {
                return Err("The isolated Bash session timed out.".into());
            }
            let reading = pending.is_empty();
            let result = if reading {
                self.child.stdout.as_mut().unwrap().read(&mut buf)
            } else {
                self.child.stdin.as_mut().unwrap().write(pending)
            };
            match result {
                Ok(0) => return Err(BROKEN.into()),
                Ok(n) if !reading => pending = &pending[n..],
                Ok(n) => {
                    frame.extend_from_slice(&buf[..n]);
                    if frame.len() > MAX_FRAME {
                        return Err("Guest response too large.".into());
                    }
                    if buf[..n].contains(&b'\n') {
                        self.remaining = self.remaining.saturating_sub(start.elapsed());
                        return serde_json::from_slice(&frame).map_err(|_| BROKEN.into());
                    }
                }
                Err(e) if e.kind() == ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(2))
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(_) => return Err(BROKEN.into()),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "Requires the prepared Linux guest and hardware virtualization"]
    fn bash_real_guest_cancels_an_active_command_and_reaps_the_vm() {
        let cancel = CancellationToken::new();
        let mut vm =
            Machine::start(serde_json::json!({"files":{},"writable":false}), &cancel).unwrap();
        let stop = cancel.clone();
        let pid = vm.child.id();
        let trigger = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(300));
            stop.cancel();
        });
        let result = vm.exchange(
            Some(serde_json::json!({"command":"sleep 60 & wait"})),
            &cancel,
        );
        assert_eq!(result.unwrap_err(), "Bash was cancelled.");
        drop(vm);
        trigger.join().unwrap();
        // waitpid cannot reap this owned child twice.
        assert_eq!(
            unsafe { libc::waitpid(pid as i32, std::ptr::null_mut(), libc::WNOHANG) },
            -1
        );
        assert_eq!(
            std::io::Error::last_os_error().raw_os_error(),
            Some(libc::ECHILD)
        );
    }
}
