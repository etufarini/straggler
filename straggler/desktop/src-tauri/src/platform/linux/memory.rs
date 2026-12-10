use crate::{platform::require_available_port, Result};
use serde::Serialize;
use std::{
    fs::{self, File},
    io::{self, Read, Seek, Write},
    mem,
    os::{
        fd::{AsFd, AsRawFd, FromRawFd, OwnedFd, RawFd},
        unix::{net::UnixStream, process::CommandExt},
    },
    path::{Component, Path, PathBuf},
    process::{Child, Command},
    sync::{mpsc, Arc},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
use zbus::{
    blocking::{connection::Builder, Connection},
    zvariant::{Fd, OwnedObjectPath, OwnedValue, Value},
};

const MIB: u64 = 1024 * 1024;
const CGROUP_ROOT: &str = "/sys/fs/cgroup";
const SYSTEMD: &str = "org.freedesktop.systemd1";
const MANAGER_PATH: &str = "/org/freedesktop/systemd1";
const MANAGER_INTERFACE: &str = "org.freedesktop.systemd1.Manager";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(1);
const GATE_TIMEOUT: Duration = Duration::from_secs(5);
pub(crate) const SAMPLE_INTERVAL: Duration = Duration::from_millis(250);
const LOW_MEMORY: &str =
    "Too little system memory is available to start the local model. Free some memory and try again.";

#[derive(Clone, Copy, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Protection {
    pub limit_mib: Option<u64>,
    pub monitoring: bool,
}

#[derive(Clone, Copy)]
struct Memory {
    available: u64,
    reserve: u64,
}

fn kib_field(contents: &str, field: &str) -> Option<u64> {
    contents.lines().find_map(|line| {
        let mut words = line.strip_prefix(field)?.split_whitespace();
        let kib: u64 = words.next()?.parse().ok()?;
        (words.next()? == "kB").then_some(())?;
        kib.checked_mul(1024)
    })
}

pub fn available_memory() -> Option<u64> {
    Some(kib_field(&fs::read_to_string("/proc/meminfo").ok()?, "MemAvailable:")? / MIB)
}

fn system_memory() -> Option<Memory> {
    let contents = fs::read_to_string("/proc/meminfo").ok()?;
    let total = kib_field(&contents, "MemTotal:")?;
    let available = kib_field(&contents, "MemAvailable:")?;
    (total > 0 && available <= total).then_some(Memory {
        available,
        reserve: (total / 8).clamp(512 * MIB, 4096 * MIB),
    })
}

fn psi_stall_time() -> Option<u64> {
    let contents = fs::read_to_string("/proc/pressure/memory").ok()?;
    contents.lines().find_map(|line| {
        line.strip_prefix("some ")?
            .split_whitespace()
            .find_map(|value| value.strip_prefix("total=")?.parse().ok())
    })
}

#[derive(Default)]
pub(crate) struct Pressure {
    previous_stalls: Option<(Instant, u64)>,
    low_since: Option<(Instant, Instant)>,
}

impl Pressure {
    pub fn sample(&mut self, now: Instant) -> (bool, bool) {
        let memory = system_memory();
        let stalls = psi_stall_time();
        (memory.is_some(), self.observe(now, memory, stalls))
    }

    fn observe(&mut self, now: Instant, memory: Option<Memory>, stalls: Option<u64>) -> bool {
        let previous = mem::replace(&mut self.previous_stalls, stalls.map(|total| (now, total)));
        let stalling = previous.zip(stalls).is_some_and(|((then, before), total)| {
            let elapsed = now.duration_since(then);
            !elapsed.is_zero()
                && elapsed <= SAMPLE_INTERVAL * 2
                && u128::from(total.saturating_sub(before)) * 10 >= elapsed.as_micros()
        });
        // Critical headroom also works without PSI. With more headroom, require
        // evidence of stalls to avoid stopping a backend over a brief dip.
        let low = memory.is_some_and(|memory| {
            memory.available <= memory.reserve / 2
                || (memory.available <= memory.reserve && stalling)
        });
        if !low {
            self.low_since = None;
            return false;
        }
        let since = self
            .low_since
            .filter(|(_, last)| now.duration_since(*last) <= SAMPLE_INTERVAL * 2)
            .map_or(now, |(since, _)| since);
        self.low_since = Some((since, now));
        now.duration_since(since) >= Duration::from_secs(1)
    }
}

#[derive(Debug)]
enum SetupError {
    Unavailable,
    LowMemory,
    Launch(String),
}

fn budget(available: u64, reserve: u64) -> std::result::Result<u64, SetupError> {
    let max = available.saturating_sub(reserve) / MIB * MIB;
    if max == 0 {
        return Err(SetupError::LowMemory);
    }
    Ok(max)
}

fn cgroup_path(contents: &str) -> Option<PathBuf> {
    let path = Path::new(contents.lines().find_map(|line| line.strip_prefix("0::"))?);
    let relative = path.strip_prefix("/").ok()?;
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return None;
    }
    Some(Path::new(CGROUP_ROOT).join(relative))
}

fn read_limit(path: &Path) -> io::Result<Option<u64>> {
    let limit = fs::read_to_string(path)?;
    if limit.trim() == "max" {
        return Ok(None);
    }
    limit.trim().parse().map(Some).map_err(io::Error::other)
}

fn scope_parent(original: &Path) -> Option<(&Path, &str)> {
    let parent = original.parent()?;
    let slice = parent.file_name()?.to_str()?;
    if !slice.ends_with(".slice") {
        return None;
    }
    // A sibling keeps the same slice limits but loses the original unit's own
    // memory controls. Keep the child in that unit when it has any configured.
    for (control, default) in [
        ("memory.max", None),
        ("memory.high", None),
        ("memory.min", Some(0)),
        ("memory.low", Some(0)),
    ] {
        if read_limit(&original.join(control)).ok()? != default {
            return None;
        }
    }
    Some((parent, slice))
}

fn cgroup_budget(path: &Path, mut budget: u64, reserve: u64) -> io::Result<u64> {
    // At the hierarchy root there is no memory.max file, and the host
    // MemAvailable value is already the upper bound.
    for group in path
        .ancestors()
        .take_while(|path| *path != Path::new(CGROUP_ROOT))
    {
        if let Some(max) = read_limit(&group.join("memory.max"))? {
            let current: u64 = fs::read_to_string(group.join("memory.current"))?
                .trim()
                .parse()
                .map_err(io::Error::other)?;
            let free = max.saturating_sub(current);
            // A restricted parent needs its own headroom scaled to its capacity.
            budget = budget.min(free.saturating_sub(reserve.min(max / 8)) / MIB * MIB);
        }
    }
    Ok(budget)
}

struct MemoryEvents {
    oom: u64,
    killed: u64,
}

impl MemoryEvents {
    fn read(file: &mut File) -> Option<Self> {
        file.rewind().ok()?;
        let mut contents = String::new();
        file.read_to_string(&mut contents).ok()?;
        let count = |key| -> Option<u64> {
            contents
                .lines()
                .find_map(|line| line.strip_prefix(key)?.parse().ok())
        };
        Some(Self {
            oom: count("oom ")?,
            killed: count("oom_kill ")?,
        })
    }

    fn shows_local_oom(self, initial: &Self) -> bool {
        // oom_kill also counts global OOM kills. Require a local OOM event
        // before reporting that this scope hit its own limit.
        self.oom > initial.oom && self.killed > initial.killed
    }
}

pub(crate) struct Scope {
    path: PathBuf,
    limit: u64,
    events: File,
    initial: MemoryEvents,
    name: String,
    connection: Connection,
}

impl Scope {
    pub fn limit_mib(&self) -> Option<u64> {
        let current = read_limit(&self.path.join("memory.max")).ok().flatten()?;
        (current > 0
            && current <= self.limit
            && read_limit(&self.path.join("memory.swap.max")).ok() == Some(Some(0)))
        .then_some(current / MIB)
    }

    pub fn reached_oom_limit(&mut self) -> bool {
        MemoryEvents::read(&mut self.events)
            .is_some_and(|events| events.shows_local_oom(&self.initial))
    }

    pub fn ended_with_oom(&self) -> Option<bool> {
        // The cgroup files can disappear before the child is reaped. The bus
        // connection holds a reference so systemd retains the unit's result
        // until we read it. Its result also covers system-wide OOM and systemd-oomd.
        let response = self
            .connection
            .call_method(
                Some(SYSTEMD),
                MANAGER_PATH,
                Some(MANAGER_INTERFACE),
                "GetUnit",
                &(&self.name,),
            )
            .ok()?;
        let path: OwnedObjectPath = response.body().deserialize().ok()?;
        let deadline = Instant::now() + SAMPLE_INTERVAL;
        loop {
            let response = self
                .connection
                .call_method(
                    Some(SYSTEMD),
                    &path,
                    Some("org.freedesktop.DBus.Properties"),
                    "Get",
                    &("org.freedesktop.systemd1.Scope", "Result"),
                )
                .ok()?;
            let value: OwnedValue = response.body().deserialize().ok()?;
            let result = String::try_from(value).ok()?;
            if result == "oom-kill" {
                return Some(true);
            }
            if result != "success" || Instant::now() >= deadline {
                return Some(false);
            }
            thread::sleep(Duration::from_millis(10));
        }
    }
}

fn user_manager() -> zbus::Result<Connection> {
    // The per-user systemd manager belongs to the login user's local bus.
    // The app may itself have been launched with a private session bus.
    let uid = unsafe { libc::geteuid() };
    let address = format!("unix:path=/run/user/{uid}/bus");
    Builder::address(address.as_str())?
        .method_timeout(REQUEST_TIMEOUT)
        .build()
}

fn manager_call(
    connection: &Connection,
    method: &str,
    body: &(impl serde::Serialize + zbus::zvariant::DynamicType),
) -> zbus::Result<()> {
    connection.call_method(
        Some(SYSTEMD),
        MANAGER_PATH,
        Some(MANAGER_INTERFACE),
        method,
        body,
    )?;
    Ok(())
}

fn make_scope(
    connection: Connection,
    name: String,
    pid: u32,
    pidfd: OwnedFd,
    limit: u64,
    reserve: u64,
) -> std::result::Result<Scope, SetupError> {
    let original = process_cgroup(pid).ok_or(SetupError::Unavailable)?;
    let (parent, slice) = scope_parent(&original).ok_or(SetupError::Unavailable)?;
    let expected = parent.join(&name);
    let properties = vec![
        ("PIDFDs", Value::from(vec![Fd::from(pidfd.as_fd())])),
        ("Slice", Value::from(slice)),
        ("MemoryMax", Value::from(limit)),
        ("MemorySwapMax", Value::from(0u64)),
        ("OOMPolicy", Value::from("kill")),
        ("CollectMode", Value::from("inactive-or-failed")),
        ("AddRef", Value::from(true)),
    ];
    let auxiliary: Vec<(&str, Vec<(&str, Value<'_>)>)> = Vec::new();
    manager_call(
        &connection,
        "StartTransientUnit",
        &(&name, "fail", &properties, &auxiliary),
    )
    .map_err(|_| SetupError::Unavailable)?;

    // StartTransientUnit queues a job. Verify the child's actual membership
    // and kernel settings before allowing exec, even after a successful reply.
    let deadline = Instant::now() + REQUEST_TIMEOUT;
    loop {
        if process_cgroup(pid).as_ref() == Some(&expected) {
            break;
        }
        if Instant::now() >= deadline {
            return Err(SetupError::Unavailable);
        }
        thread::sleep(Duration::from_millis(10));
    }
    let available = system_memory().ok_or(SetupError::Unavailable)?.available;
    let host_budget = limit.min(budget(available, reserve)?);
    let adjusted =
        cgroup_budget(parent, host_budget, reserve).map_err(|_| SetupError::Unavailable)?;
    if adjusted == 0 {
        return Err(SetupError::LowMemory);
    }
    if adjusted < limit {
        manager_call(
            &connection,
            "SetUnitProperties",
            &(&name, true, vec![("MemoryMax", Value::from(adjusted))]),
        )
        .map_err(|_| SetupError::Unavailable)?;
    }
    let mut events =
        File::open(expected.join("memory.events.local")).map_err(|_| SetupError::Unavailable)?;
    let initial = MemoryEvents::read(&mut events).ok_or(SetupError::Unavailable)?;
    let scope = Scope {
        path: expected,
        limit: adjusted,
        events,
        initial,
        name,
        connection,
    };
    if scope.limit_mib().is_none() {
        return Err(SetupError::Unavailable);
    }
    Ok(scope)
}

fn process_cgroup(pid: u32) -> Option<PathBuf> {
    cgroup_path(&fs::read_to_string(format!("/proc/{pid}/cgroup")).ok()?)
}

pub(crate) fn spawn(
    run: Uuid,
    port: u16,
    command: impl Fn() -> Command,
) -> Result<(Child, Option<Scope>)> {
    let error = |error| format!("Cannot start llama.cpp: {error}");
    if let Some(memory) = system_memory() {
        let limit = budget(memory.available, memory.reserve).map_err(|_| LOW_MEMORY)?;
        match gated_spawn(command(), move |pid, pidfd| {
            let connection = user_manager().map_err(|_| SetupError::Unavailable)?;
            let scope = make_scope(
                connection,
                format!("straggler-{run}.scope"),
                pid,
                pidfd,
                limit,
                memory.reserve,
            )?;
            require_available_port(port).map_err(SetupError::Launch)?;
            Ok(scope)
        })
        .map_err(error)?
        {
            Ok((child, scope)) => return Ok((child, Some(scope))),
            Err(SetupError::LowMemory) => return Err(LOW_MEMORY.into()),
            Err(SetupError::Launch(reason)) => return Err(reason),
            Err(SetupError::Unavailable) => {}
        }
        // Scope setup can take time. Recheck live headroom before the fallback.
        if let Some(memory) = system_memory() {
            let limit = budget(memory.available, memory.reserve).map_err(|_| LOW_MEMORY)?;
            if fs::read_to_string("/proc/self/cgroup")
                .ok()
                .as_deref()
                .and_then(cgroup_path)
                .and_then(|path| cgroup_budget(&path, limit, memory.reserve).ok())
                == Some(0)
            {
                return Err(LOW_MEMORY.into());
            }
        }
    }
    require_available_port(port)?;
    command().spawn().map(|child| (child, None)).map_err(error)
}

fn gated_spawn<T: Send + 'static>(
    mut command: Command,
    setup: impl FnOnce(u32, OwnedFd) -> std::result::Result<T, SetupError> + Send + 'static,
) -> io::Result<std::result::Result<(Child, T), SetupError>> {
    let (parent, child) = UnixStream::pair()?;
    parent.set_read_timeout(Some(GATE_TIMEOUT))?;
    parent.set_write_timeout(Some(GATE_TIMEOUT))?;
    child.set_read_timeout(Some(GATE_TIMEOUT))?;
    child.set_write_timeout(Some(GATE_TIMEOUT))?;
    let parent = Arc::new(parent);
    let setup_socket = parent.clone();
    let (respond, outcome) = mpsc::sync_channel(1);
    thread::Builder::new().spawn(move || {
        let result = receive_pidfd(setup_socket.as_raw_fd())
            .map_err(|_| SetupError::Unavailable)
            .and_then(|(pid, pidfd)| setup(pid, pidfd));
        // A failed setup must never let this child exec, even in a partially
        // configured scope. The caller can launch a fresh fallback child.
        let allow = result.is_ok();
        if respond.send(result).is_ok() {
            let _ = (&*setup_socket).write_all(&[u8::from(allow)]);
        }
    })?;
    // Only raw syscalls and stack data are used after fork. The other end
    // holds the pidfd received from this child, so a delayed systemd job
    // cannot attach an unrelated process through a recycled numeric PID.
    unsafe {
        command.pre_exec(move || {
            libc::close(parent.as_raw_fd());
            send_pidfd(child.as_raw_fd())?;
            let mut allow = 0u8;
            if libc::read(child.as_raw_fd(), (&raw mut allow).cast(), 1) != 1 || allow != 1 {
                return Err(io::Error::from_raw_os_error(libc::ECANCELED));
            }
            Ok(())
        });
    };
    let started = command.spawn();
    drop(command);
    // A stalled bus cannot hang startup. On timeout the child has already
    // left the gate, and the worker only holds a pidfd for that specific child.
    let configured = outcome
        .recv_timeout(REQUEST_TIMEOUT)
        .unwrap_or(Err(SetupError::Unavailable));
    match (started, configured) {
        (Ok(child), Ok(scope)) => Ok(Ok((child, scope))),
        (Err(error), Err(setup)) if error.raw_os_error() == Some(libc::ECANCELED) => Ok(Err(setup)),
        (Err(error), _) => Err(error),
        (Ok(mut child), Err(setup)) => {
            // Losing the child before exec also closes Rust's error pipe.
            // Reap it before returning the setup failure to the supervisor.
            child.wait()?;
            Ok(Err(setup))
        }
    }
}

// One socket message carries the child's PID and its kernel-issued pidfd.
fn pidfd_message(
    pid: &mut u32,
    vector: &mut libc::iovec,
    control: &mut [libc::cmsghdr; 2],
) -> libc::msghdr {
    *vector = libc::iovec {
        iov_base: (pid as *mut u32).cast(),
        iov_len: size_of::<u32>(),
    };
    // Two aligned headers have room for one header and one fd on Linux.
    let mut message: libc::msghdr = unsafe { mem::zeroed() };
    message.msg_iov = vector;
    message.msg_iovlen = 1;
    message.msg_control = control.as_mut_ptr().cast();
    message.msg_controllen = unsafe { libc::CMSG_SPACE(size_of::<RawFd>() as u32) } as usize;
    message
}

fn send_pidfd(socket: RawFd) -> io::Result<()> {
    let mut pid = unsafe { libc::getpid() } as u32;
    let descriptor = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };
    if descriptor < 0 {
        return Err(io::Error::from_raw_os_error(libc::ECANCELED));
    }
    let fd = descriptor as RawFd;
    let mut vector = unsafe { mem::zeroed() };
    let mut control = unsafe { mem::zeroed() };
    let message = pidfd_message(&mut pid, &mut vector, &mut control);
    let sent = unsafe {
        let header = libc::CMSG_FIRSTHDR(&message);
        (*header).cmsg_level = libc::SOL_SOCKET;
        (*header).cmsg_type = libc::SCM_RIGHTS;
        (*header).cmsg_len = libc::CMSG_LEN(size_of::<RawFd>() as u32) as usize;
        libc::CMSG_DATA(header).cast::<RawFd>().write_unaligned(fd);
        let sent = libc::sendmsg(socket, &message, libc::MSG_NOSIGNAL);
        libc::close(fd);
        sent
    };
    if sent != size_of::<u32>() as isize {
        return Err(io::Error::from_raw_os_error(libc::ECANCELED));
    }
    Ok(())
}

fn receive_pidfd(socket: RawFd) -> io::Result<(u32, OwnedFd)> {
    let mut pid = 0;
    let mut vector = unsafe { mem::zeroed() };
    let mut control = unsafe { mem::zeroed() };
    let mut message = pidfd_message(&mut pid, &mut vector, &mut control);
    let received = unsafe {
        libc::recvmsg(
            socket,
            &mut message,
            libc::MSG_CMSG_CLOEXEC | libc::MSG_WAITALL,
        )
    };
    let header = unsafe { libc::CMSG_FIRSTHDR(&message).as_ref() }
        .filter(|header| {
            header.cmsg_level == libc::SOL_SOCKET && header.cmsg_type == libc::SCM_RIGHTS
        })
        .ok_or_else(|| io::Error::from_raw_os_error(libc::EBADF))?;
    let fd =
        unsafe { OwnedFd::from_raw_fd(libc::CMSG_DATA(header).cast::<RawFd>().read_unaligned()) };
    if received != size_of::<u32>() as isize || pid <= 1 {
        return Err(io::Error::from_raw_os_error(libc::EINVAL));
    }
    Ok((pid, fd))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, os::unix::process::ExitStatusExt, sync::mpsc};

    #[test]
    fn memory_budget_keeps_the_reserve_and_rejects_exhausted_headroom() {
        assert_eq!(budget(2048 * MIB + 100, 512 * MIB).unwrap(), 1536 * MIB);
        assert!(matches!(
            budget(512 * MIB, 512 * MIB),
            Err(SetupError::LowMemory)
        ));
        assert!(matches!(
            budget(22 * MIB, 512 * MIB),
            Err(SetupError::LowMemory)
        ));
        assert!(cgroup_path("0::/../../some.scope").is_none());
        assert!(cgroup_path("0::relative.scope").is_none());
        assert_eq!(
            cgroup_path("0::/app.slice/a.scope").unwrap(),
            Path::new(CGROUP_ROOT).join("app.slice/a.scope")
        );
    }

    #[test]
    fn system_pressure_requires_sustained_low_headroom() {
        let start = Instant::now();
        let mut policy = Pressure::default();
        let low = Some(Memory {
            available: 400 * MIB,
            reserve: 512 * MIB,
        });
        for tick in 0..8 {
            assert!(!policy.observe(start + SAMPLE_INTERVAL * tick, low, Some(0)));
        }
        for tick in 8..12 {
            assert!(!policy.observe(
                start + SAMPLE_INTERVAL * tick,
                low,
                Some(u64::from(tick - 7) * 100_000),
            ));
        }
        assert!(policy.observe(start + SAMPLE_INTERVAL * 12, low, Some(500_000)));
        assert!(!policy.observe(start + SAMPLE_INTERVAL * 13, None, Some(600_000)));
        let critical = Some(Memory {
            available: 200 * MIB,
            reserve: 512 * MIB,
        });
        for tick in 14..18 {
            assert!(!policy.observe(start + SAMPLE_INTERVAL * tick, critical, None));
        }
        assert!(policy.observe(start + SAMPLE_INTERVAL * 18, critical, None));
    }

    #[test]
    fn a_new_scope_preserves_the_slice_and_leaves_unit_memory_controls_in_place() {
        let fixture = tempfile::tempdir().unwrap();
        let slice = fixture.path().join("session.slice");
        let original = slice.join("app.service");
        fs::create_dir_all(&original).unwrap();
        for (control, value) in [
            ("memory.max", "max"),
            ("memory.high", "max"),
            ("memory.min", "0"),
            ("memory.low", "0"),
        ] {
            fs::write(original.join(control), value).unwrap();
        }
        assert_eq!(
            scope_parent(&original),
            Some((slice.as_path(), "session.slice"))
        );
        assert!(scope_parent(&original.join("nested")).is_none());

        for (control, default) in [
            ("memory.max", "max"),
            ("memory.high", "max"),
            ("memory.low", "0"),
        ] {
            let file = original.join(control);
            fs::write(&file, "536870912").unwrap();
            assert!(scope_parent(&original).is_none());
            fs::write(file, default).unwrap();
        }
        fs::remove_file(original.join("memory.max")).unwrap();
        assert!(scope_parent(&original).is_none());
    }

    #[test]
    fn only_a_local_oom_with_an_oom_kill_supports_the_limit_diagnosis() {
        let initial = MemoryEvents { oom: 2, killed: 1 };
        assert!(!MemoryEvents { oom: 2, killed: 2 }.shows_local_oom(&initial));
        assert!(!MemoryEvents { oom: 3, killed: 1 }.shows_local_oom(&initial));
        assert!(MemoryEvents { oom: 3, killed: 2 }.shows_local_oom(&initial));
    }

    #[test]
    fn gate_holds_exec_until_setup_and_reaps_rejected_children() {
        let fixture = tempfile::tempdir().unwrap();
        let marker = fixture.path().join("alive");
        let command = || {
            let mut command = Command::new("python3");
            command
                .args([
                    "-I",
                    "-c",
                    "import pathlib, sys; pathlib.Path(sys.argv[1]).touch()",
                ])
                .arg(&marker);
            command
        };
        let (pid_sender, rejected) = mpsc::channel();
        let outcome = gated_spawn(command(), move |pid, _| {
            pid_sender.send(pid).unwrap();
            Err::<(), _>(SetupError::Unavailable)
        })
        .unwrap();
        assert!(matches!(outcome, Err(SetupError::Unavailable)));
        assert!(!marker.exists());
        assert!(!Path::new(&format!("/proc/{}", rejected.recv().unwrap())).exists());

        let before_exec = marker.clone();
        let (mut child, pid) = gated_spawn(command(), move |pid, pidfd| {
            assert!(!before_exec.exists());
            let fd = fs::read_link(format!("/proc/self/fd/{}", pidfd.as_raw_fd())).unwrap();
            assert_eq!(fd, Path::new("anon_inode:[pidfd]"));
            Ok(pid)
        })
        .unwrap()
        .unwrap();
        assert_eq!(child.id(), pid);
        assert!(child.wait().unwrap().success());
        assert!(marker.exists());
    }

    #[test]
    fn gate_reaps_a_child_that_exits_before_sending_its_pidfd() {
        let mut command = Command::new("true");
        // Simulate a child lost before exec without signaling any process.
        unsafe { command.pre_exec(|| libc::_exit(1)) };
        let outcome = gated_spawn(command, |_, _| Ok(())).unwrap();
        assert!(matches!(outcome, Err(SetupError::Unavailable)));
    }

    #[test]
    fn an_occupied_port_rejects_the_gated_child_before_exec() {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let outcome = gated_spawn(Command::new("true"), move |_, _| {
            let result = require_available_port(port).map_err(SetupError::Launch);
            drop(listener);
            result
        })
        .unwrap();
        assert!(matches!(outcome, Err(SetupError::Launch(reason)) if reason.contains("IN USE")));
    }

    #[test]
    #[ignore = "requires a user systemd instance with cgroups v2 and PIDFDs support"]
    fn real_scope_caps_memory_before_exec_and_reports_oom() {
        let memory = system_memory().expect("Linux memory counters");
        assert!(memory.available > memory.reserve + 128 * MIB);
        let connection = user_manager().unwrap();
        let mut command = Command::new("python3");
        command.args([
            "-I",
            "-c",
            r#"
from pathlib import Path
cg = Path('/proc/self/cgroup').read_text().strip().removeprefix('0::/')
scope = Path('/sys/fs/cgroup') / cg
assert (scope / 'memory.max').read_text().strip() == str(48 * 1024**2)
assert (scope / 'memory.swap.max').read_text().strip() == '0'
data = []
while len(data) < 80:
    data.append(bytearray(1024**2))
"#,
        ]);
        let name = format!("straggler-test-{}.scope", Uuid::new_v4());
        let (mut child, scope) = gated_spawn(command, move |pid, fd| {
            make_scope(connection, name, pid, fd, 48 * MIB, memory.reserve)
        })
        .unwrap()
        .unwrap();
        assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGKILL));
        thread::sleep(SAMPLE_INTERVAL);
        assert_eq!(scope.ended_with_oom(), Some(true));
    }
}
