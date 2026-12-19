use std::{collections::BTreeMap, fs};
use straggler_desktop::{
    configuration::{environment::Environment, model_files::ModelFileKind, speculation},
    Settings,
};

const HELP: &str = "--spec-type none,draft-simple,draft-mtp,draft-dspark\n--spec-draft-model FNAME";

#[test]
fn speculative_modes_select_no_draft_embedded_heads_or_an_explicit_gguf() {
    let work = tempfile::tempdir().unwrap();
    let environment = Environment::from_variables(
        BTreeMap::from([("HOME".into(), work.path().as_os_str().to_owned())]),
        None,
    )
    .unwrap();
    let mut settings = Settings::default();
    assert_eq!(
        speculation::arguments(&settings, "", &environment).unwrap(),
        Vec::<String>::new()
    );
    assert_eq!(
        speculation::arguments(&settings, HELP, &environment).unwrap(),
        ["--spec-type", "none"]
    );
    settings.mtp = "model".into();
    assert_eq!(
        speculation::arguments(&settings, HELP, &environment).unwrap(),
        ["--spec-type", "draft-mtp"]
    );
    settings.mtp = "file".into();
    assert!(speculation::arguments(&settings, HELP, &environment).is_err());
    let path = work.path().join("custom ' $(touch unsafe).gguf");
    fs::write(&path, b"GGUFfake").unwrap();
    settings.mtp_file = path.to_str().unwrap().into();
    assert_eq!(
        speculation::arguments(&settings, HELP, &environment).unwrap(),
        vec![
            "--spec-type",
            "draft-mtp",
            "--spec-draft-model",
            path.to_str().unwrap()
        ]
    );
    let legacy = HELP.replace("--spec-draft-model", "--model-draft");
    assert_eq!(
        speculation::arguments(&settings, &legacy, &environment).unwrap()[2],
        "--model-draft"
    );
    settings.mtp = "dspark".into();
    let dspark_only = HELP.replace(",draft-mtp", "");
    assert_eq!(
        speculation::arguments(&settings, &dspark_only, &environment).unwrap(),
        [
            "--spec-type",
            "draft-dspark",
            "--spec-draft-model",
            path.to_str().unwrap()
        ]
    );
    let legacy = dspark_only.replace("--spec-draft-model", "--model-draft");
    assert_eq!(
        speculation::arguments(&settings, &legacy, &environment).unwrap()[2],
        "--model-draft"
    );
    for (help, error) in [
        (
            HELP.replace(",draft-dspark", ""),
            "does not advertise draft-dspark",
        ),
        (
            HELP.replace("\n--spec-draft-model FNAME", ""),
            "external draft-model option",
        ),
    ] {
        assert!(speculation::arguments(&settings, &help, &environment)
            .unwrap_err()
            .contains(error));
    }
    let missing = Settings {
        mtp_file: String::new(),
        ..settings.clone()
    };
    assert!(speculation::arguments(&missing, HELP, &environment)
        .unwrap_err()
        .contains("Choose DSpark draft file"));
    fs::write(&path, b"not a GGUF").unwrap();
    assert!(ModelFileKind::Mtp
        .validate(&path)
        .unwrap_err()
        .contains("GGUF"));
    assert!(speculation::arguments(&settings, HELP, &environment)
        .unwrap_err()
        .contains("DSpark draft file must be a GGUF file"));
    fs::remove_file(&path).unwrap();
    assert!(speculation::arguments(&settings, HELP, &environment).is_err());
    assert!(!work.path().join("unsafe").exists());
}

#[test]
fn speculative_modes_are_detected_in_the_spec_type_option() {
    for method in ["draft-mtp", "draft-dspark"] {
        assert!(speculation::supported(HELP, method));
        assert!(speculation::supported(
            &format!("--spec-type={method}"),
            method
        ));
        assert!(speculation::supported(
            &format!("--spec-type [none|draft-simple|\n {method}]"),
            method
        ));
        for help in [
            format!("--spec-type [none|{method}-other]"),
            format!("--spec-type={method}-other"),
            format!("--other {method}"),
            format!("--spec-type none\n--other {method}"),
            format!("--spec-type-other {method}"),
        ] {
            assert!(!speculation::supported(&help, method), "{help}");
        }
    }
    let work = tempfile::tempdir().unwrap();
    let mut environment = Environment::from_variables(
        BTreeMap::from([("HOME".into(), work.path().as_os_str().to_owned())]),
        None,
    )
    .unwrap();
    let settings = Settings {
        mtp: "dspark".into(),
        mtp_file: "/missing.gguf".into(),
        ..Settings::default()
    };
    assert!(speculation::arguments(&settings, "--spec-type none", &environment).is_err());
    for name in [
        "LLAMA_ARG_SPEC_TYPE",
        "LLAMA_ARG_SPEC_DRAFT_MODEL",
        "LLAMA_ARG_MODEL_DRAFT",
    ] {
        for value in ["", "external"] {
            environment.variables.insert(name.into(), value.into());
            assert_eq!(speculation::native_override(&environment), name);
            assert!(speculation::arguments(&settings, "", &environment)
                .unwrap()
                .is_empty());
            assert_eq!(environment.value(name).as_deref(), Some(value));
            environment.variables.remove(std::ffi::OsStr::new(name));
        }
    }
}

#[test]
fn profiles_preserve_options_and_model_changes_reset_only_model_specific_fields() {
    let settings = Settings {
        model: "/main.gguf".into(),
        ssd_offload: "on".into(),
        engram_loading: "on".into(),
        engram_file: "/engram.gguf_file".into(),
        chat_template_file: "/custom.jinja".into(),
        mtp: "file".into(),
        mtp_file: "/draft.gguf".into(),
        context: "8192".into(),
        ..Settings::default()
    };
    let mut loaded = Settings::from_profile(&settings.profile_data().unwrap()).unwrap();
    assert_eq!(loaded, settings);
    loaded.select_model("/main.gguf".into());
    assert_eq!(loaded, settings);
    loaded.select_model("/other.gguf".into());
    let expected = Settings {
        model: "/other.gguf".into(),
        context: "auto".into(),
        ..Settings::default()
    };
    assert_eq!(loaded, expected);
    let legacy_profile = Settings::from_profile("model=/main.gguf").unwrap();
    assert!(legacy_profile.engram_file.is_empty());
    assert_eq!(legacy_profile.engram_loading, "auto");
    assert_eq!(legacy_profile.ssd_offload, "off");
    let mut legacy_json = serde_json::to_value(&settings).unwrap();
    let fields = legacy_json.as_object_mut().unwrap();
    fields.remove("ssd_offload");
    fields.remove("engram_file");
    fields.remove("engram_loading");
    let legacy: Settings = serde_json::from_value(legacy_json).unwrap();
    assert_eq!(legacy.ssd_offload, "off");
    assert!(legacy.engram_file.is_empty());
    assert_eq!(legacy.engram_loading, "auto");
    for data in [
        "model=/main.gguf\nengram_loading=on --host example",
        "model=/main.gguf\nssd_offload=on --host example",
        "model=/main.gguf\nmtp=unknown",
        "model=/main.gguf\nengram_file=relative.gguf",
        "model=/main.gguf\nchat_template_file=relative.jinja",
        "model=/main.gguf\nmtp_file=relative.gguf",
    ] {
        assert!(Settings::from_profile(data).is_err());
    }
}

#[test]
fn model_option_environment_controls_preserve_alias_and_empty_precedence() {
    let work = tempfile::tempdir().unwrap();
    let mut variables = BTreeMap::from([
        ("HOME".into(), work.path().as_os_str().to_owned()),
        ("LLAMA_CHAT_TEMPLATE_FILE".into(), "/legacy.jinja".into()),
        ("MIR_CHAT_TEMPLATE_FILE".into(), "/mir.jinja".into()),
        ("STRAGGLER_CHAT_TEMPLATE_FILE".into(), "".into()),
        ("MIR_MTP".into(), "model".into()),
        ("STRAGGLER_MTP".into(), "dspark".into()),
        ("STRAGGLER_MTP_FILE".into(), "/selected.gguf".into()),
    ]);
    let environment = Environment::from_variables(variables.clone(), None).unwrap();
    let settings = Settings::from_environment(&environment).unwrap();
    assert_eq!(settings.chat_template_file, "");
    assert_eq!(settings.mtp, "dspark");
    assert_eq!(settings.mtp_file, "/selected.gguf");
    variables.insert("STRAGGLER_MTP".into(), "".into());
    let environment = Environment::from_variables(variables, None).unwrap();
    assert!(Settings::from_environment(&environment).is_err());
}
