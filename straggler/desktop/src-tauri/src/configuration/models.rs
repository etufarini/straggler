use crate::{
    workspace::{KvDimensions, Model},
    Result,
};
use std::{
    fs::{self, File},
    io::{BufReader, Read},
    path::{Path, PathBuf},
};

// Bound wide trees separately from the cost of opening candidate headers.
const MAX_ENTRIES: usize = 100_000;
const MAX_CANDIDATES: usize = 4096;
const MAX_METADATA_READS: usize = 500_000;

// A fixed-size accumulator keeps discovery bounded even when general.architecture
// follows the dimensions. Do not mix fields from different architectures.
#[derive(Default)]
struct Dimensions {
    prefix: Option<String>,
    blocks: Option<u32>,
    kv_heads: Option<u32>,
    key_length: Option<u32>,
    value_length: Option<u32>,
    context: Option<u32>,
    embedding: Option<u32>,
    heads: Option<u32>,
    invalid: bool,
}

impl Dimensions {
    fn record(&mut self, key: &str, value: Option<u32>) {
        let Some((prefix, name)) = key.split_once('.') else {
            return;
        };
        let destination = match name {
            // A uniform KV row per block overcounts hybrid and compressed attention.
            "attention.recurrent_layers" | "attention.compress_ratios" | "ssm.state_size" => {
                self.invalid = true;
                return;
            }
            "block_count" => &mut self.blocks,
            "attention.head_count_kv" => &mut self.kv_heads,
            "attention.key_length" => &mut self.key_length,
            "attention.value_length" => &mut self.value_length,
            "context_length" => &mut self.context,
            "embedding_length" => &mut self.embedding,
            "attention.head_count" => &mut self.heads,
            _ => return,
        };
        let namespace = self.prefix.get_or_insert_with(|| prefix.to_owned());
        if namespace != prefix || destination.is_some() || value.is_none() {
            self.invalid = true;
        }
        *destination = value;
    }

    fn finish(self, architecture: &str) -> Option<KvDimensions> {
        if self.invalid || architecture.is_empty() || self.prefix.as_deref() != Some(architecture) {
            return None;
        }
        let head_width = || {
            let (embedding, heads) = (self.embedding?, self.heads?);
            (embedding % heads == 0).then_some(embedding / heads)
        };
        Some(KvDimensions {
            blocks: self.blocks?,
            kv_heads: self.kv_heads?,
            key_length: self.key_length.or_else(head_width)?,
            value_length: self.value_length.or_else(head_width)?,
            context_length: self.context,
        })
    }
}

struct Metadata {
    dimensions: Dimensions,
    reader: BufReader<File>,
    position: u64,
    limit: u64,
    operations: usize,
    big_endian: bool,
    projector: bool,
    has_ple: bool,
    mtp: bool,
    pooling: Option<u32>,
    name: String,
    bert_context: Option<u32>,
    architecture: String,
}

impl Metadata {
    fn position_after(&self, length: u64) -> Option<u64> {
        // Track the logical position even when the reader has prefetched bytes.
        self.position
            .checked_add(length)
            .filter(|position| *position <= self.limit)
    }

    fn read(&mut self, bytes: &mut [u8]) -> Option<()> {
        let position = self.position_after(bytes.len() as u64)?;
        if self.operations == MAX_METADATA_READS {
            return None;
        }
        self.reader.read_exact(bytes).ok()?;
        self.position = position;
        self.operations += 1;
        Some(())
    }

    fn number(&mut self, length: usize) -> Option<u64> {
        let mut bytes = [0; 8];
        if self.big_endian {
            self.read(&mut bytes[8 - length..])?;
            Some(u64::from_be_bytes(bytes))
        } else {
            self.read(&mut bytes[..length])?;
            Some(u64::from_le_bytes(bytes))
        }
    }

    fn skip(&mut self, length: u64) -> Option<()> {
        let position = self.position_after(length)?;
        self.reader
            .seek_relative(i64::try_from(length).ok()?)
            .ok()?;
        self.position = position;
        Some(())
    }

    fn string(&mut self, keep: bool) -> Option<String> {
        let size = self.number(8)?;
        if keep && size <= 4096 {
            let mut bytes = vec![0; size as usize];
            self.read(&mut bytes)?;
            return String::from_utf8(bytes).ok();
        }
        self.skip(size)?;
        Some(String::new())
    }

    fn scalar_size(kind: u64) -> Option<usize> {
        match kind {
            0 | 1 | 7 => Some(1),
            2 | 3 => Some(2),
            4..=6 => Some(4),
            10..=12 => Some(8),
            _ => None,
        }
    }

    fn value(&mut self, kind: u64, key: &str) -> Option<bool> {
        if let Some(size) = Self::scalar_size(kind) {
            let value = self.number(size)?;
            let signed_positive =
                !matches!(kind, 1 | 3 | 5 | 11) || value & (1 << (size * 8 - 1)) == 0;
            let positive_integer = !matches!(kind, 6 | 12) && value > 0 && signed_positive;
            let dimension = if positive_integer && kind != 7 {
                u32::try_from(value).ok()
            } else {
                None
            };
            if key == "bert.context_length" {
                self.bert_context = dimension;
            }
            if key.ends_with(".pooling_type") {
                self.pooling = dimension;
            }
            self.dimensions.record(key, dimension);
            self.has_ple |=
                positive_integer && kind != 7 && key.ends_with(".embedding_length_per_layer_input");
            self.mtp |= positive_integer && kind != 7 && key.ends_with(".nextn_predict_layers");
            return Some(key == "split.no" && positive_integer);
        }
        // Per-layer arrays and other non-scalar dimensions need a different estimate.
        self.dimensions.record(key, None);
        if kind == 8 {
            let value = self.string(matches!(
                key,
                "general.name" | "general.type" | "general.architecture"
            ))?;
            // Only dedicated draft architectures are conclusive. A main model
            // can include its own MTP layers or have "draft" in its filename.
            if key == "general.name" {
                self.name = value;
                return Some(false);
            }
            if key == "general.architecture" {
                self.architecture = value;
                return Some(matches!(
                    self.architecture.as_str(),
                    "gemma4-assistant" | "dflash" | "dspark"
                ));
            }
            if key == "general.type" && value == "mmproj" {
                self.projector = true;
            }
            return Some(key == "general.type" && matches!(value.as_str(), "mmproj" | "adapter"));
        }
        if kind != 9 {
            return None;
        }
        let subtype = self.number(4)?;
        let count = self.number(8)?;
        if let Some(size) = Self::scalar_size(subtype) {
            self.skip((size as u64).checked_mul(count)?)?;
        } else if subtype == 8 {
            // Each string uses at least one read for its length. Large tokenizers
            // can use the remaining header budget across multiple arrays.
            if count > (MAX_METADATA_READS - self.operations) as u64 {
                return None;
            }
            for _ in 0..count {
                self.string(false)?;
            }
        } else {
            return None;
        }
        Some(false)
    }

    fn ple_tensor(&mut self) -> Option<()> {
        if self.string(true)? != "per_layer_token_embd.weight" {
            return None;
        }
        let dimensions = self.number(4)?;
        if !(1..=4).contains(&dimensions) {
            return None;
        }
        for _ in 0..dimensions {
            if self.number(8)? == 0 {
                return None;
            }
        }
        self.number(4)?; // Tensor type
        self.number(8)?; // Tensor offset
        Some(())
    }
}

#[derive(Default)]
struct Gguf {
    kv: Option<KvDimensions>,
    excluded: bool,
    projector: bool,
    has_ple: bool,
    mtp: bool,
    pooling: Option<u32>,
    name: String,
    bert_context: Option<u32>,
    architecture: String,
    ple_only: bool,
    no_tensors: bool,
}

pub(crate) fn embedding_name(path: &Path) -> Result<String> {
    let Some(info) = File::open(path).ok().and_then(inspect_gguf) else {
        return Ok(String::new());
    };
    if info.architecture == "bert" && info.bert_context.is_none() {
        return Err(
            "Missing or invalid bert.context_length. Choose a complete embedding GGUF.".into(),
        );
    }
    Ok(info.name)
}

fn inspect_gguf(file: File) -> Option<Gguf> {
    let limit = file.metadata().ok()?.len().min(32 * 1024 * 1024);
    let mut metadata = Metadata {
        dimensions: Default::default(),
        reader: BufReader::new(file),
        position: 0,
        limit,
        operations: 0,
        big_endian: false,
        projector: false,
        has_ple: false,
        mtp: false,
        pooling: None,
        name: String::new(),
        bert_context: None,
        architecture: String::new(),
    };
    let mut magic = [0; 4];
    metadata.read(&mut magic)?;
    if &magic != b"GGUF" {
        return None;
    }
    let mut version = [0; 4];
    metadata.read(&mut version)?;
    metadata.big_endian = !matches!(u32::from_le_bytes(version), 2 | 3);
    if metadata.big_endian && !matches!(u32::from_be_bytes(version), 2 | 3) {
        return None;
    }
    let tensors = metadata.number(8)?;
    let count = metadata.number(8)?;
    if count > 100_000 {
        return None;
    }
    let mut excluded = false;
    for _ in 0..count {
        let key = metadata.string(true)?;
        let kind = metadata.number(4)?;
        excluded |= metadata.value(kind, &key)?;
    }
    let ple_only = tensors == 1 && metadata.ple_tensor().is_some();
    Some(Gguf {
        kv: metadata.dimensions.finish(&metadata.architecture),
        excluded: excluded || ple_only,
        projector: metadata.projector,
        has_ple: metadata.has_ple,
        mtp: metadata.mtp,
        pooling: metadata.pooling,
        name: metadata.name,
        bert_context: metadata.bert_context,
        architecture: metadata.architecture,
        ple_only,
        no_tensors: tensors == 0,
    })
}

pub(super) fn is_engram(file: File) -> bool {
    inspect_gguf(file).is_some_and(|metadata| metadata.ple_only)
}

pub(crate) fn default_model_path(models: &[Model]) -> String {
    models
        .iter()
        .find(|model| !model.missing_shard && !model.embedding)
        .map(|model| model.path.clone())
        .unwrap_or_default()
}

pub fn discover(root: &Path) -> Result<Vec<Model>> {
    Ok(scan(root)?.models)
}

#[derive(Default)]
pub(crate) struct Scan {
    pub models: Vec<Model>,
    pub warning: String,
}

pub(crate) fn scan(root: &Path) -> Result<Scan> {
    scan_with_limits(root, MAX_ENTRIES, MAX_CANDIDATES)
}

fn scan_with_limits(
    root: &Path,
    mut entries_left: usize,
    mut candidates_left: usize,
) -> Result<Scan> {
    if root.as_os_str().is_empty() {
        return Ok(Scan::default());
    }
    let mut models = Vec::new();
    let mut pending = vec![root.to_owned()];
    let mut skipped = 0;
    let mut limited = false;
    while let Some(directory) = pending.pop() {
        let first_model = models.len();
        let mut projectors = Vec::new();
        let mut dspark_targets = std::collections::BTreeSet::new();
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if directory == root => {
                return Err(format!("Cannot read models folder: {error}"));
            }
            Err(_) => {
                skipped += 1;
                continue;
            }
        };
        'entries: for entry in entries {
            if entries_left == 0 {
                limited = true;
                break;
            }
            entries_left -= 1;
            let Ok(entry) = entry else {
                skipped += 1;
                continue;
            };
            // DirEntry::file_type does not follow directory symlinks.
            let Ok(kind) = entry.file_type() else {
                skipped += 1;
                continue;
            };
            if kind.is_dir() {
                pending.push(entry.path());
                continue;
            }
            let path = entry.path();
            let gguf_extension = has_gguf_extension(&path);
            let file_name = entry.file_name();
            let model_name = file_name.to_str().filter(|name| {
                !name.starts_with("._") && (gguf_extension || name.eq_ignore_ascii_case(".gguf"))
            });
            if !(gguf_extension || model_name.is_some()) || !path.is_file() {
                continue;
            }
            if candidates_left == 0 {
                limited = true;
                break;
            }
            candidates_left -= 1;
            // Read each candidate header once per directory. An inspection failure
            // retains a possible model but cannot identify a projector.
            let metadata = File::open(&path)
                .ok()
                .and_then(inspect_gguf)
                .unwrap_or_default();
            if metadata.projector && gguf_extension {
                projectors.push(path);
                continue;
            }
            // DSpark is a separate draft. Require a dedicated draft header and
            // an adjacent Target-DSpark file. Never select the file automatically.
            if matches!(metadata.architecture.as_str(), "dspark" | "dflash") {
                if let Some(name) = model_name {
                    if let Some((target, _)) = name.to_ascii_lowercase().split_once("-dspark") {
                        if !target.is_empty() {
                            dspark_targets.insert(target.to_owned());
                        }
                    }
                }
            }
            if metadata.excluded {
                continue;
            }
            let Some(name) = model_name else {
                continue;
            };
            let split = split_file_name(name);
            // A standalone vocabulary has no weights. A split can deliberately
            // store metadata alone in its first part.
            if split.is_some_and(|(_, part, _)| part != 1)
                || (metadata.no_tensors && !matches!(split, Some((_, _, 2..))))
            {
                continue;
            }
            let Some(value) = path.to_str() else {
                continue;
            };
            let mut size_bytes = fs::metadata(&path).ok().map(|file| file.len());
            let mut missing_shard = false;
            if let Some((prefix, _, total)) = split {
                for part in split_part_names(name, prefix, total).skip(1) {
                    let shard = directory.join(part);
                    if let Some(file) = fs::metadata(shard).ok().filter(|file| file.is_file()) {
                        size_bytes = size_bytes.and_then(|size| size.checked_add(file.len()));
                    } else if metadata.has_ple && !missing_shard {
                        // llama.cpp can replace one missing shard if it held only the PLE table.
                        missing_shard = true;
                        size_bytes = None;
                    } else {
                        continue 'entries;
                    }
                }
            }
            models.push(Model {
                embedding: matches!(metadata.pooling, Some(1..=3))
                    || (metadata.pooling.is_none()
                        && matches!(
                            metadata.architecture.as_str(),
                            "bert" | "nomic-bert" | "jina-bert-v2" | "modern-bert"
                        )),
                kv: metadata.kv,
                size_bytes,
                path: value.into(),
                template: super::templates::candidate(&path),
                projector: None,
                missing_shard,
                engram: metadata.has_ple,
                mtp: metadata.mtp,
                external_mtp: metadata.mtp || metadata.architecture == "gemma4",
                dspark: !metadata.architecture.is_empty(),
                label: path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .into_owned(),
            });
        }
        for model in &mut models[first_model..] {
            let stem = Path::new(&model.path)
                .file_stem()
                .and_then(|name| name.to_str())
                .unwrap_or_default()
                .to_ascii_lowercase();
            model.dspark &= dspark_targets.contains(&stem)
                || stem
                    .match_indices('-')
                    .any(|(i, _)| dspark_targets.contains(&stem[..i]));
            model.projector = match_projector(Path::new(&model.path), &projectors);
        }
        if limited {
            break;
        }
    }
    models.sort_by(|left, right| left.path.cmp(&right.path));
    let mut warnings = Vec::new();
    if skipped > 0 {
        warnings.push(format!("Model scan incomplete. Could not read {skipped} folder entries. Check folder permissions and refresh models."));
    }
    if limited {
        warnings.push(
            "Model scan incomplete. Scan limit reached. Choose a smaller models folder.".into(),
        );
    }
    Ok(Scan {
        models,
        warning: warnings.join("\n"),
    })
}

/// llama.cpp's split GGUF convention identifies a file group, not model capabilities.
pub fn split_file_name(name: &str) -> Option<(&str, u32, u32)> {
    let (stem, extension) = name.rsplit_once('.')?;
    if !extension.eq_ignore_ascii_case("gguf") {
        return None;
    }
    let (first, total) = stem.rsplit_once("-of-")?;
    let (prefix, part) = first.rsplit_once('-')?;
    if prefix.is_empty() || part.len() != 5 || total.len() != 5 {
        return None;
    }
    let part: u32 = part.parse().ok()?;
    let total: u32 = total.parse().ok()?;
    (part > 0 && part <= total).then_some((prefix, part, total))
}

// Only the part number changes. Case-sensitive filesystems and remote
// repositories require the exact spelling of the original suffix.
pub(crate) fn split_part_names<'a>(
    name: &'a str,
    prefix: &'a str,
    total: u32,
) -> impl Iterator<Item = String> + 'a {
    let extension = name.rsplit('.').next().unwrap_or_default();
    (1..=total).map(move |part| format!("{prefix}-{part:05}-of-{total:05}.{extension}"))
}

/// Pair adjacent projector components by filename prefix only; capability comes from /props.
pub fn projector_candidate(model: &Path) -> Option<String> {
    let mut candidates = Vec::new();
    for entry in fs::read_dir(model.parent()?).ok()?.flatten() {
        let path = entry.path();
        if path != model
            && has_gguf_extension(&path)
            && path.is_file()
            && File::open(&path)
                .ok()
                .and_then(inspect_gguf)
                .is_some_and(|metadata| metadata.projector)
        {
            candidates.push(path);
        }
    }
    match_projector(model, &candidates)
}

fn has_gguf_extension(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("gguf"))
}

fn match_projector(model: &Path, candidates: &[PathBuf]) -> Option<String> {
    if candidates.len() == 1 {
        return candidates[0].to_str().map(str::to_owned);
    }
    let model_name = model.file_stem()?.to_str()?.to_ascii_lowercase();
    let mut matches = candidates
        .iter()
        .filter_map(|candidate| {
            let name = candidate.file_stem()?.to_str()?.to_ascii_lowercase();
            let name = name.strip_prefix("mmproj-").unwrap_or(&name);
            let prefix: usize = model_name
                .split('-')
                .zip(name.split('-'))
                .take_while(|(left, right)| !left.is_empty() && left == right)
                .map(|(part, _)| part.len() + 1)
                .sum();
            (prefix > 0).then_some((prefix, candidate))
        })
        .collect::<Vec<_>>();
    matches.sort_by_key(|(prefix, _)| std::cmp::Reverse(*prefix));
    let (prefix, candidate) = matches.first()?;
    if matches.get(1).is_some_and(|(next, _)| next == prefix) {
        return None;
    }
    candidate.to_str().map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn bounded_scan_keeps_results_and_warns_without_disclosing_paths() {
        let work = tempfile::tempdir().unwrap();
        let root = work.path();
        for name in ["one.gguf", "two.gguf"] {
            fs::write(root.join(name), b"unknown").unwrap();
        }
        for (entries, candidates) in [(1, 2), (2, 1)] {
            let result = scan_with_limits(root, entries, candidates).unwrap();
            assert_eq!(result.models.len(), 1);
            assert!(result.warning.contains("limit reached"));
            assert!(!result.warning.contains(root.to_str().unwrap()));
        }
        assert!(scan_with_limits(root, 2, 2).unwrap().warning.is_empty());
        let missing = root.join("private-folder");
        let error = scan(&missing).err().unwrap();
        assert!(error.contains("Cannot read models folder"));
        assert!(!error.contains("private-folder"));
    }

    #[test]
    fn inaccessible_subfolder_does_not_hide_readable_siblings() {
        let work = tempfile::tempdir().unwrap();
        let root = work.path();
        let denied = root.join("private-folder");
        fs::create_dir(&denied).unwrap();
        fs::write(root.join("available.gguf"), b"unknown").unwrap();
        fs::set_permissions(&denied, fs::Permissions::from_mode(0o000)).unwrap();
        let can_read = fs::read_dir(&denied).is_ok();
        let result = scan(root).unwrap();
        fs::set_permissions(&denied, fs::Permissions::from_mode(0o700)).unwrap();
        assert_eq!(result.models.len(), 1);
        // A privileged test process can still read mode 000 directories.
        assert_eq!(result.warning.is_empty(), can_read);
        assert!(!result.warning.contains("private-folder"));
    }
}
