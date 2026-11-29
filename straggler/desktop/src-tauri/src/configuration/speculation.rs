use super::{capabilities::supports, environment::Environment, model_files::ModelFileKind};
use crate::{workspace::Settings, Result};
use std::path::Path;

pub fn native_override(environment: &Environment) -> String {
    [
        "LLAMA_ARG_SPEC_TYPE",
        "LLAMA_ARG_SPEC_DRAFT_MODEL",
        "LLAMA_ARG_MODEL_DRAFT",
        "LLAMA_ARG_SPEC_DRAFT_HF_REPO",
        "LLAMA_ARG_HF_REPO_DRAFT",
    ]
    .into_iter()
    .filter(|name| environment.value(name).is_some())
    .collect::<Vec<_>>()
    .join(", ")
}

pub fn supported(help: &str, method: &str) -> bool {
    let mut active = false;
    for line in help.lines() {
        if line.trim_start().starts_with('-') {
            if supports(line, "--spec-type") {
                active = true;
            } else if active {
                break;
            }
        }
        if active
            && line
                .split(|character: char| character.is_whitespace() || "[]{}|,".contains(character))
                .any(|word| word == method)
        {
            return true;
        }
    }
    false
}

pub fn file_flag(help: &str) -> Option<&'static str> {
    ["--spec-draft-model", "--model-draft"]
        .into_iter()
        .find(|flag| supports(help, flag))
}

pub fn file_kind(settings: &Settings) -> Option<ModelFileKind> {
    match settings.mtp.as_str() {
        "file" => Some(ModelFileKind::Mtp),
        "dspark" => Some(ModelFileKind::Dspark),
        _ => None,
    }
}

pub fn arguments(
    settings: &Settings,
    help: &str,
    environment: &Environment,
) -> Result<Vec<String>> {
    if !native_override(environment).is_empty() {
        return Ok(Vec::new());
    }
    if settings.mtp == "off" {
        return Ok(if supports(help, "--spec-type") {
            vec!["--spec-type".into(), "none".into()]
        } else {
            Vec::new()
        });
    }
    let method = if settings.mtp == "dspark" {
        "draft-dspark"
    } else {
        "draft-mtp"
    };
    if !supported(help, method) {
        return Err(format!("This llama-server does not advertise {method}. Turn speculative decoding off or select a supported build."));
    }
    let mut arguments = vec!["--spec-type".into(), method.into()];
    if let Some(kind) = file_kind(settings) {
        if settings.mtp_file.is_empty() {
            return Err(format!("{} before launching.", kind.title()));
        }
        let flag = file_flag(help)
            .ok_or("This llama-server does not advertise an external draft-model option.")?;
        kind.validate(Path::new(&settings.mtp_file))?;
        arguments.extend([flag.into(), settings.mtp_file.clone()]);
    }
    Ok(arguments)
}
