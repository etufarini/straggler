use super::{
    capabilities::{option_lines, supports},
    environment::Environment,
    model_files::ModelFileKind,
};
use crate::{workspace::Settings, Result};
use std::path::Path;

pub(super) const SPEC_TYPE: &str = "--spec-type";
pub(super) const DRAFT_FLAGS: [&str; 2] = ["--spec-draft-model", "--model-draft"];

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
    option_lines(help, SPEC_TYPE).any(|line| {
        line.split(|character: char| character.is_whitespace() || "[]{}|,".contains(character))
            .any(|word| word == method || word.strip_prefix("--spec-type=") == Some(method))
    })
}

pub fn file_flag(help: &str) -> Option<&'static str> {
    DRAFT_FLAGS.into_iter().find(|flag| supports(help, flag))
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
    launch_options(settings, help, environment).map(|(arguments, _)| arguments)
}

pub(super) fn launch_options<'a>(
    settings: &'a Settings,
    help: &str,
    environment: &Environment,
) -> Result<(Vec<String>, Option<&'a Path>)> {
    if !native_override(environment).is_empty() {
        return Ok((Vec::new(), None));
    }
    if settings.mtp == "off" {
        let arguments = if supports(help, SPEC_TYPE) {
            vec![SPEC_TYPE.into(), "none".into()]
        } else {
            Vec::new()
        };
        return Ok((arguments, None));
    }
    let method = if settings.mtp == "dspark" {
        "draft-dspark"
    } else {
        "draft-mtp"
    };
    if !supported(help, method) {
        return Err(format!("This llama-server does not advertise {method}. Turn speculative decoding off or select a supported build."));
    }
    let mut arguments = vec![SPEC_TYPE.into(), method.into()];
    let Some(kind) = file_kind(settings) else {
        return Ok((arguments, None));
    };
    if settings.mtp_file.is_empty() {
        return Err(format!("{} before launching.", kind.title()));
    }
    let flag = file_flag(help)
        .ok_or("This llama-server does not advertise an external draft-model option.")?;
    let draft = Path::new(&settings.mtp_file);
    kind.validate(draft)?;
    arguments.extend([flag.into(), settings.mtp_file.clone()]);
    Ok((arguments, Some(draft)))
}
