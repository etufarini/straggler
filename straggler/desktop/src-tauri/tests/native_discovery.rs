mod support;

use std::{collections::BTreeMap, fs};
use std::{
    os::unix::fs::PermissionsExt,
    sync::Arc,
    time::{Duration, Instant},
};
use straggler_desktop::{
    configuration::{capabilities, environment::Environment, models},
    platform,
    workspace::Settings,
};

fn isolated_environment(
    root: &std::path::Path,
    bundled: Option<std::path::PathBuf>,
) -> Environment {
    Environment::from_variables(
        BTreeMap::from([
            ("HOME".into(), root.as_os_str().to_owned()),
            ("PATH".into(), std::env::var_os("PATH").unwrap_or_default()),
        ]),
        bundled,
    )
    .unwrap()
}

fn unused_port() -> u16 {
    support::reserve_server_port().local_addr().unwrap().port()
}

#[test]
fn external_build_version_comes_from_stderr_without_release_date_or_metadata_files() {
    use straggler_desktop::configuration::{native::NativeConfiguration, storage::Paths};
    let work = tempfile::tempdir().unwrap();
    let bin = work.path().join("bin");
    fs::create_dir(&bin).unwrap();
    let server = bin.join("llama-server");
    fs::write(&server, include_bytes!("../../tests/fixtures/server.py")).unwrap();
    fs::set_permissions(&server, fs::Permissions::from_mode(0o755)).unwrap();
    let native = NativeConfiguration::new(isolated_environment(work.path(), None)).unwrap();
    let config = native
        .snapshot(
            &Paths {
                llama: work.path().to_string_lossy().into_owned(),
                ..Paths::default()
            },
            Settings {
                port: unused_port().to_string(),
                ..Settings::default()
            },
        )
        .unwrap();
    assert!(config.server_available);
    assert_eq!(config.build["version"], "0.9.0-test");
    assert_eq!(config.build["buildNumber"], 42);
    assert_eq!(config.build["commit"], "abc1234");
    assert!(config.build["releaseDate"].is_null());
}

#[test]
fn a_mismatched_bundled_version_is_reported_and_cannot_be_launched() {
    use straggler_desktop::configuration::{native::NativeConfiguration, storage::Paths};
    let work = tempfile::tempdir().unwrap();
    let server = work.path().join("straggler-llama-server");
    fs::write(&server, include_bytes!("../../tests/fixtures/server.py")).unwrap();
    fs::set_permissions(&server, fs::Permissions::from_mode(0o755)).unwrap();
    let native = NativeConfiguration::new(isolated_environment(work.path(), Some(server))).unwrap();
    let model = work.path().join("model.gguf");
    fs::write(&model, []).unwrap();
    let settings = Settings {
        model: model.to_str().unwrap().into(),
        port: unused_port().to_string(),
        ..Settings::default()
    };
    let config = native
        .snapshot(&Paths::default(), settings.clone())
        .unwrap();
    assert!(!config.server_available);
    assert!(config.warning.contains("pinned source commit"));
    assert!(native
        .launch(&Paths::default(), &settings)
        .unwrap_err()
        .contains("pinned source commit"));
}

#[test]
fn shutdown_cancels_and_reaps_a_stalled_discovery_process() {
    use straggler_desktop::configuration::{native::NativeConfiguration, storage::Paths};
    let work = tempfile::tempdir().unwrap();
    let bin = work.path().join("bin");
    fs::create_dir(&bin).unwrap();
    let server = bin.join("llama-server");
    fs::write(&server, b"#!/usr/bin/env python3\nimport os,time\nfrom pathlib import Path\nPath(__file__).with_name('pid').write_text(str(os.getpid()))\nwhile True: time.sleep(0.01)\n").unwrap();
    fs::set_permissions(&server, fs::Permissions::from_mode(0o755)).unwrap();
    let native =
        Arc::new(NativeConfiguration::new(isolated_environment(work.path(), None)).unwrap());
    let service = native.clone();
    let paths = Paths {
        llama: work.path().to_str().unwrap().into(),
        ..Paths::default()
    };
    let worker = std::thread::spawn(move || {
        service.snapshot(
            &paths,
            Settings {
                port: unused_port().to_string(),
                ..Settings::default()
            },
        )
    });
    let deadline = Instant::now() + Duration::from_secs(10);
    while !bin.join("pid").exists() && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    native.cancel_discovery().unwrap();
    assert!(worker.join().unwrap().is_err());
    let pid: i32 = fs::read_to_string(bin.join("pid"))
        .unwrap()
        .parse()
        .unwrap();
    assert_eq!(unsafe { libc::kill(pid, 0) }, -1);
    assert_eq!(
        std::io::Error::last_os_error().raw_os_error(),
        Some(libc::ESRCH)
    );
}

#[test]
fn help_parsing_keeps_wrapped_kv_lists_separate_and_validates_selected_capabilities() {
    let help = "--model FNAME\n--port PORT\n--cache-type-k TYPE allowed values: f16, q8_0,\n q4_0\n--cache-type-k-draft TYPE allowed values: unexpected\n--cache-type-v TYPE allowed values: f16, q8_0\n--split-mode {none,layer,row,tensor}\n--device DEV\n--gpu-layers N\n--ctx-size N\n";
    assert_eq!(
        capabilities::cache_types(help, "--cache-type-k"),
        ["f16", "q8_0", "q4_0"]
    );
    assert_eq!(
        capabilities::cache_types(help, "--cache-type-v"),
        ["f16", "q8_0"]
    );
    assert_eq!(
        capabilities::split_modes(help),
        ["none", "layer", "row", "tensor"]
    );
    assert!(!capabilities::supports(help, "--cache-type-k-draft-other"));
    let devices = capabilities::devices("Available devices:\n  Future.0: Accelerator (8192 MiB, 4096 MiB free)\n  CPU0: Native CPU\n");
    assert_eq!(devices.len(), 2);
    assert_eq!(
        capabilities::device_memory(&devices)[0]["availableMiB"],
        4096
    );
    let work = tempfile::tempdir().unwrap();
    let environment = Environment::from_variables(
        BTreeMap::from([("HOME".into(), work.path().as_os_str().to_owned())]),
        None,
    )
    .unwrap();
    let mut settings = Settings {
        device: "none".into(),
        cache_type_v: "f16".into(),
        split_mode: "row".into(),
        gpu_layers: "all".into(),
        ..Settings::default()
    };
    let arguments = capabilities::arguments(&settings, help, Some(&devices), &environment).unwrap();
    assert!(!arguments
        .iter()
        .any(|value| matches!(value.as_str(), "--ctx-size" | "--split-mode")));
    assert!(arguments
        .windows(2)
        .any(|pair| pair == ["--gpu-layers", "0"]));
    assert_eq!(&arguments[arguments.len() - 2..], ["--host", "127.0.0.1"]);
    settings.device = "Missing0".into();
    assert!(
        capabilities::arguments(&settings, help, Some(&devices), &environment)
            .unwrap_err()
            .contains("unavailable")
    );
    settings.device = "auto".into();
    settings.cache_type_v = "q4_0".into();
    assert!(
        capabilities::arguments(&settings, help, Some(&devices), &environment)
            .unwrap_err()
            .contains("not advertised")
    );
}

fn gguf(kind: &str, split: u16, big_endian: bool) -> Vec<u8> {
    let mut data = b"GGUF".to_vec();
    let number = |value: u64, length: usize, data: &mut Vec<u8>| {
        if big_endian {
            data.extend_from_slice(&value.to_be_bytes()[8 - length..]);
        } else {
            data.extend_from_slice(&value.to_le_bytes()[..length]);
        }
    };
    number(3, 4, &mut data);
    number(2, 8, &mut data); // Model weights are present.
    number(2, 8, &mut data);
    for (key, value_type, value) in [
        ("general.type", 8, kind.as_bytes()),
        ("split.no", 2, &split.to_le_bytes()[..]),
    ] {
        number(key.len() as u64, 8, &mut data);
        data.extend_from_slice(key.as_bytes());
        number(value_type, 4, &mut data);
        if value_type == 8 {
            number(value.len() as u64, 8, &mut data);
            data.extend_from_slice(value);
        } else {
            number(u64::from(split), 2, &mut data);
        }
    }
    data
}

#[test]
fn kv_dimensions_use_one_architecture_and_reject_invalid_widths() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("test.gguf");
    let inspect = |extra: &[(&str, u32)]| {
        let mut data = gguf("model", 0, false);
        data[16..24].copy_from_slice(&(6 + extra.len() as u64).to_le_bytes());
        for (key, value) in [
            ("test.block_count", 32u32),
            ("test.attention.head_count_kv", 8),
            ("test.context_length", 8192),
        ]
        .iter()
        .chain(extra)
        {
            data.extend((key.len() as u64).to_le_bytes());
            data.extend(key.as_bytes());
            data.extend(4_u32.to_le_bytes());
            data.extend(value.to_le_bytes());
        }
        data.extend(20_u64.to_le_bytes());
        data.extend(b"general.architecture");
        data.extend(8_u32.to_le_bytes());
        data.extend(4_u64.to_le_bytes());
        data.extend(b"test");
        fs::write(&path, data).unwrap();
        models::discover(dir.path()).unwrap().remove(0).kv
    };
    let kv = inspect(&[
        ("test.attention.key_length", 64),
        ("test.attention.value_length", 128),
    ])
    .unwrap();
    assert_eq!(
        (
            kv.blocks,
            kv.kv_heads,
            kv.key_length,
            kv.value_length,
            kv.context_length
        ),
        (32, 8, 64, 128, Some(8192))
    );
    let inferred = inspect(&[
        ("test.embedding_length", 4096),
        ("test.attention.head_count", 32),
    ])
    .unwrap();
    assert_eq!((inferred.key_length, inferred.value_length), (128, 128));
    for key in [
        "attention.recurrent_layers",
        "attention.compress_ratios",
        "ssm.state_size",
    ] {
        assert!(inspect(&[
            ("test.attention.key_length", 256),
            ("test.attention.value_length", 256),
            (&format!("test.{key}"), 1),
        ])
        .is_none());
    }
    for heads in [0, 3] {
        assert!(inspect(&[
            ("test.embedding_length", 4096),
            ("test.attention.head_count", heads)
        ])
        .is_none());
    }
    assert!(inspect(&[
        ("other.embedding_length", 4096),
        ("test.attention.head_count", 32)
    ])
    .is_none());
    assert!(inspect(&[]).is_none());
}

#[test]
fn model_discovery_uses_metadata_recurses_and_preserves_unknown_files() {
    let work = tempfile::tempdir().unwrap();
    let root = work.path();
    fs::create_dir(root.join(".hidden")).unwrap();
    fs::write(
        root.join("misleading-mmproj-name.gguf"),
        gguf("model", 0, false),
    )
    .unwrap();
    fs::write(root.join("component.gguf"), gguf("mmproj", 0, false)).unwrap();
    fs::write(root.join("continuation.gguf"), gguf("model", 1, false)).unwrap();
    fs::write(root.join(".hidden/model.GGUF"), gguf("model", 0, true)).unwrap();
    let nested = root.join("gemma/v1.3/Q4/weights");
    fs::create_dir_all(&nested).unwrap();
    fs::write(nested.join("draft-mtp.gguf"), gguf("model", 0, false)).unwrap();
    let mut vocab = gguf("model", 0, false);
    vocab[8..16].fill(0);
    fs::write(nested.join("renamed.gguf"), vocab).unwrap();
    for architecture in ["gemma4-assistant", "dflash", "future", "dspark"] {
        let mut data = gguf("model", 0, false);
        data[16..24].copy_from_slice(&3_u64.to_le_bytes());
        data.extend(20_u64.to_le_bytes());
        data.extend(b"general.architecture");
        data.extend(8_u32.to_le_bytes());
        data.extend((architecture.len() as u64).to_le_bytes());
        data.extend(architecture.as_bytes());
        if architecture == "dspark" {
            fs::write(nested.join("future-DSpark.gguf"), data).unwrap();
            continue;
        }
        if architecture == "future" {
            data[16..24].copy_from_slice(&4_u64.to_le_bytes());
            let key = b"future.nextn_predict_layers";
            data.extend((key.len() as u64).to_le_bytes());
            data.extend(key);
            data.extend(4_u32.to_le_bytes());
            data.extend(1_u32.to_le_bytes());
        }
        fs::write(nested.join(format!("{architecture}.gguf")), data).unwrap();
    }
    fs::write(root.join("unknown.gguf"), b"Unknown metadata").unwrap();
    fs::write(root.join("._resource.gguf"), []).unwrap();
    std::os::unix::fs::symlink(root, root.join("directory-cycle")).unwrap();
    let models = models::discover(root).unwrap();
    for model in &models {
        assert_eq!(model.mtp, model.label.ends_with("future.gguf"));
        assert_eq!(model.dspark, model.label.ends_with("future.gguf"));
    }
    assert_eq!(
        models
            .iter()
            .map(|model| model.label.as_str())
            .collect::<Vec<_>>(),
        [
            ".hidden/model.GGUF",
            "gemma/v1.3/Q4/weights/draft-mtp.gguf",
            "gemma/v1.3/Q4/weights/future.gguf",
            "misleading-mmproj-name.gguf",
            "unknown.gguf"
        ]
    );
    let empty = root.join("empty");
    fs::create_dir(&empty).unwrap();
    assert!(models::discover(&empty).unwrap().is_empty());
}

#[test]
fn native_port_inspection_blocks_busy_ports_and_identifies_owned_sockets() {
    let listener = support::reserve_server_port();
    let port = listener.local_addr().unwrap().port();
    let inspected = platform::inspect_port(port).unwrap();
    assert!(inspected.occupied);
    let process = inspected
        .listeners
        .iter()
        .find(|owner| owner.pid == std::process::id())
        .expect("Native services must identify this process's own listener");
    assert!(!process.identity.is_empty());
    let identity = platform::identity(process.pid).unwrap();
    assert_eq!(identity.identity, process.identity);
    drop(listener);
    assert!(!platform::inspect_port(port).unwrap().occupied);
}

#[test]
fn malformed_and_bounded_gguf_metadata_remains_selectable_without_reading_tensors() {
    use std::io::{Seek, SeekFrom, Write};

    fn header(version: u32, count: u64) -> Vec<u8> {
        let mut bytes = b"GGUF".to_vec();
        bytes.extend(version.to_le_bytes());
        bytes.extend(0_u64.to_le_bytes());
        bytes.extend(count.to_le_bytes());
        bytes
    }

    fn string(bytes: &mut Vec<u8>, value: &str) {
        bytes.extend((value.len() as u64).to_le_bytes());
        bytes.extend(value.as_bytes());
    }

    let work = tempfile::tempdir().unwrap();
    let root = work.path();
    let mut oversized = header(3, 1);
    oversized.extend(u64::MAX.to_le_bytes());
    let mut strings = header(3, 2);
    let string_count = 500_001u64;
    string(&mut strings, "tokenizer.ggml.tokens");
    strings.extend(9_u32.to_le_bytes());
    strings.extend(8_u32.to_le_bytes());
    strings.extend(string_count.to_le_bytes());
    strings.resize(strings.len() + string_count as usize * 8, 0);
    // The adapter would be excluded if discovery accepted this oversized array.
    string(&mut strings, "general.type");
    strings.extend(8_u32.to_le_bytes());
    string(&mut strings, "adapter");
    let mut unknown_type = header(3, 1);
    string(&mut unknown_type, "future");
    unknown_type.extend(99_u32.to_le_bytes());
    let mut version_two = gguf("model", 0, false);
    version_two[4..8].copy_from_slice(&2_u32.to_le_bytes());
    for (name, bytes) in [
        ("future.gguf", header(99, 0)),
        ("truncated.gguf", b"GGUF\x03".to_vec()),
        ("oversized.gguf", oversized),
        ("too-many-fields.gguf", header(3, 100_001)),
        ("too-many-strings.gguf", strings),
        ("unknown-type.gguf", unknown_type),
        ("v2.gguf", version_two),
    ] {
        fs::write(root.join(name), bytes).unwrap();
    }
    let mut budget = fs::File::create(root.join("metadata-budget.gguf")).unwrap();
    let mut bytes = header(3, 1);
    string(&mut bytes, "ignored");
    bytes.extend(8_u32.to_le_bytes());
    bytes.extend((33_u64 * 1024 * 1024).to_le_bytes());
    budget.write_all(&bytes).unwrap();
    budget.seek(SeekFrom::Current(33 * 1024 * 1024)).unwrap();
    budget.write_all(&[0]).unwrap();
    fs::write(root.join("adapter.gguf"), gguf("adapter", 0, false)).unwrap();
    std::os::unix::fs::symlink(root.join("v2.gguf"), root.join("linked.gguf")).unwrap();
    std::os::unix::fs::symlink(root.join("missing.gguf"), root.join("broken.gguf")).unwrap();
    let link = root.join("root-link");
    std::os::unix::fs::symlink(root, &link).unwrap();
    let expected = [
        "future.gguf",
        "linked.gguf",
        "metadata-budget.gguf",
        "oversized.gguf",
        "too-many-fields.gguf",
        "too-many-strings.gguf",
        "truncated.gguf",
        "unknown-type.gguf",
        "v2.gguf",
    ];
    for directory in [root, &link] {
        let discovered = models::discover(directory).unwrap();
        let labels: Vec<_> = discovered
            .iter()
            .map(|model| model.label.as_str())
            .collect();
        assert_eq!(labels, expected);
    }
}

#[test]
fn projector_pairing_requires_identified_components_and_an_unambiguous_prefix() {
    let directory = tempfile::tempdir().unwrap();
    let root = directory.path();
    let model = root.join("sample-chat-q4.gguf");
    fs::write(&model, gguf("model", 0, false)).unwrap();
    let nested = root.join("nested");
    fs::create_dir(&nested).unwrap();
    fs::write(nested.join("sample-chat-q4.gguf"), gguf("model", 0, false)).unwrap();
    let assert_projector = |expected| {
        assert_eq!(models::projector_candidate(&model), expected);
        let discovered = models::discover(root).unwrap();
        assert_eq!(discovered.len(), 2);
        assert_eq!(discovered[0].label, "nested/sample-chat-q4.gguf");
        assert_eq!(discovered[0].projector, None);
        assert_eq!(discovered[1].projector, expected);
    };
    let first = root.join("mmproj-other-f16.gguf");
    fs::write(&first, gguf("mmproj", 0, false)).unwrap();
    assert_projector(first.to_str().map(str::to_owned));
    let second = root.join("mmproj-unrelated-f16.gguf");
    fs::write(&second, gguf("mmproj", 0, false)).unwrap();
    assert_projector(None);
    let matched = root.join("mmproj-sample-chat-f16.gguf");
    fs::write(&matched, gguf("mmproj", 0, false)).unwrap();
    assert_projector(matched.to_str().map(str::to_owned));
    fs::write(
        root.join("mmproj-sample-chat-q8.gguf"),
        gguf("mmproj", 0, false),
    )
    .unwrap();
    assert_projector(None);
}

#[test]
fn uppercase_multipart_requires_all_parts_and_counts_their_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let first = "model-00001-of-00002.GGUF";
    fs::write(dir.path().join(first), b"first").unwrap();
    assert!(models::discover(dir.path()).unwrap().is_empty());
    fs::write(dir.path().join("model-00002-of-00002.GGUF"), b"last").unwrap();
    let found = models::discover(dir.path()).unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].label, first);
    assert_eq!(found[0].size_bytes, Some(9));
}

#[cfg(target_os = "linux")]
#[test]
fn external_server_library_lookup_is_scoped_to_the_selected_binary() {
    use std::ffi::OsStr;
    let work = tempfile::tempdir().unwrap();
    let mut env = isolated_environment(work.path(), None);
    let key = OsStr::new("LD_LIBRARY_PATH");
    let lookup = |env: &Environment, server: &std::path::Path| {
        env.command(server)
            .get_envs()
            .find(|(k, _)| *k == key)
            .and_then(|(_, v)| v.map(OsStr::to_owned))
    };
    for name in [
        "build with spaces",
        "bad:dir",
        "bad;dir",
        "$ORIGIN",
        "writable",
    ] {
        let bin = work.path().join(name);
        fs::create_dir(&bin).unwrap();
        let server = bin.join("llama-server");
        fs::write(&server, []).unwrap();
        assert_eq!(lookup(&env, &server), None);
        fs::write(bin.join("libllama-server-impl.so"), []).unwrap();
        if name == "writable" {
            fs::set_permissions(&bin, fs::Permissions::from_mode(0o777)).unwrap();
        }
        if name != "build with spaces" {
            assert_eq!(lookup(&env, &server), None);
            continue;
        }
        assert_eq!(lookup(&env, &server).as_deref(), Some(bin.as_os_str()));
        assert_eq!(lookup(&env, &bin.join("another-tool")), None);
        let bundled = isolated_environment(work.path(), Some(server.clone()));
        assert_eq!(lookup(&bundled, &server), None);
        env.variables.insert(key.into(), "/existing".into());
        assert_eq!(
            lookup(&env, &server).unwrap(),
            std::env::join_paths([bin.as_path(), std::path::Path::new("/existing")]).unwrap()
        );
        assert_eq!(env.value("LD_LIBRARY_PATH").as_deref(), Some("/existing"));
        env.variables.remove(key);
    }
}

#[test]
fn hybrid_gguf_retains_engram_and_mtp_without_a_uniform_cache_estimate() {
    let dir = tempfile::tempdir().unwrap();
    let mut data = gguf("model", 0, false);
    data[16..24].copy_from_slice(&10_u64.to_le_bytes());
    data.extend(20_u64.to_le_bytes());
    data.extend(b"general.architecture");
    data.extend(8_u32.to_le_bytes());
    data.extend(8_u64.to_le_bytes());
    data.extend(b"qwen4exp");
    for (field, value) in [
        ("block_count", 41u32),
        ("attention.head_count_kv", 2),
        ("attention.key_length", 256),
        ("attention.value_length", 256),
        ("ssm.state_size", 128),
        ("nextn_predict_layers", 1),
        ("embedding_length_per_layer_input", 128),
    ] {
        let key = format!("qwen4exp.{field}");
        data.extend((key.len() as u64).to_le_bytes());
        data.extend(key.as_bytes());
        data.extend(4_u32.to_le_bytes());
        data.extend(value.to_le_bytes());
    }
    fs::write(dir.path().join("no_engram.gguf"), data).unwrap();
    let model = models::discover(dir.path()).unwrap().remove(0);
    assert!(model.mtp && model.engram && model.kv.is_none());
    assert!(capabilities::summary("", &[])["buildNote"]
        .as_str()
        .unwrap()
        .contains("--help"));
}
