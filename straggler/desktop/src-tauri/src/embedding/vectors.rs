use super::*;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Copy, Hash, PartialEq, Eq)]
pub(crate) enum Scope {
    Chat(Uuid),
    Project(Uuid),
    Bot(Uuid),
    Temporary(Uuid),
}
impl Scope {
    fn group(self) -> Group {
        match self {
            Self::Chat(_) | Self::Temporary(_) => Group::Chats,
            Self::Project(_) => Group::Projects,
            Self::Bot(_) => Group::Bots,
        }
    }
    fn id(self) -> Uuid {
        match self {
            Self::Chat(id) | Self::Temporary(id) | Self::Project(id) | Self::Bot(id) => id,
        }
    }
}
pub(crate) struct Chunk {
    pub id: Uuid,
    pub section: usize,
    pub text: String,
    pub start: usize,
    pub header: Option<String>,
}
type Map = HashMap<String, Vec<f32>>;
#[derive(Default, Clone, Serialize, Deserialize)]
struct Index {
    profile: String,
    vectors: Map,
}
#[derive(Default)]
struct Memory {
    warming: HashSet<Scope>,
    pending: HashMap<Scope, Uuid>,
    hot: Option<(Scope, Index)>,
    temporary: HashMap<Scope, Index>,
    epoch: u64,
    cleared: HashMap<Group, u64>,
    removed: HashMap<Scope, u64>,
    busy: HashSet<Scope>,
    error: Option<String>,
}
impl Memory {
    fn valid(&self, scope: Scope, epoch: u64) -> bool {
        self.cleared.get(&scope.group()).is_none_or(|e| *e <= epoch)
            && self.removed.get(&scope).is_none_or(|e| *e <= epoch)
    }
}
pub(super) struct Cache {
    root: PathBuf,
    state: Mutex<Memory>,
}
impl Cache {
    pub fn new(data: PathBuf) -> Self {
        Self {
            root: data.join("search-vectors"),
            state: Default::default(),
        }
    }
    fn lock(&self) -> std::sync::MutexGuard<'_, Memory> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }
    pub fn error(&self) -> Option<String> {
        self.lock().error.clone()
    }
    pub fn busy(&self) -> bool {
        !self.lock().busy.is_empty()
    }
    fn directory(&self) -> Result<bool> {
        match fs::symlink_metadata(&self.root) {
            Ok(m) if m.is_dir() => Ok(true),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
            _ => Err("Invalid vector cache directory.".into()),
        }
    }
    fn path(&self, scope: Scope) -> PathBuf {
        self.root
            .join(format!("{:?}-{}.json", scope.group(), scope.id()))
    }
    fn entries(&self) -> Result<Vec<(Group, PathBuf, u64)>> {
        let mut files = vec![];
        if self.directory()? {
            for entry in fs::read_dir(&self.root).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let name = entry.file_name();
                let Some((group, id)) = name
                    .to_str()
                    .and_then(|s| s.strip_suffix(".json"))
                    .and_then(|s| s.split_once('-'))
                else {
                    continue;
                };
                if Uuid::parse_str(id).is_err() {
                    continue;
                }
                let group = match group {
                    "Chats" => Group::Chats,
                    "Projects" => Group::Projects,
                    "Bots" => Group::Bots,
                    _ => continue,
                };
                let m = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
                if m.is_file() {
                    files.push((group, entry.path(), m.len()))
                }
            }
        }
        Ok(files)
    }
    pub fn sizes(&self) -> Result<HashMap<Group, u64>> {
        let _state = self.lock();
        let mut sizes = HashMap::new();
        for (g, _, size) in self.entries()? {
            *sizes.entry(g).or_default() += size;
        }
        Ok(sizes)
    }
    pub fn clear(&self, group: Group) -> Result<()> {
        let mut state = self.lock();
        state.epoch += 1;
        let epoch = state.epoch;
        state.cleared.insert(group, epoch);
        if state.hot.as_ref().is_some_and(|(s, _)| s.group() == group) {
            state.hot = None;
        }
        state.removed.retain(|s, _| s.group() != group);
        state.error = None;
        if group == Group::Chats {
            state.temporary.clear()
        }
        for (g, path, _) in self.entries()? {
            if group == g {
                fs::remove_file(path).map_err(|e| e.to_string())?
            }
        }
        Ok(())
    }
    pub fn forget(&self, scope: Scope) -> Result<()> {
        let mut state = self.lock();
        state.epoch += 1;
        let epoch = state.epoch;
        state.removed.insert(scope, epoch);
        if state.hot.as_ref().is_some_and(|(s, _)| *s == scope) {
            state.hot = None;
        }
        if matches!(scope, Scope::Temporary(_)) {
            state.temporary.remove(&scope);
        } else if self.directory()? {
            match fs::remove_file(self.path(scope)) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Ok(())
    }
    fn load(&self, scope: Scope, state: &mut Memory) -> Result<Index> {
        if matches!(scope, Scope::Temporary(_)) {
            return Ok(state.temporary.remove(&scope).unwrap_or_default());
        }
        if state.hot.as_ref().is_some_and(|(id, _)| *id == scope) {
            return Ok(state.hot.take().unwrap().1);
        }
        let path = self.path(scope);
        if self.directory()?
            && fs::symlink_metadata(&path)
                .is_ok_and(|m| m.is_file() && m.len() <= 128 * 1024 * 1024)
        {
            return Ok(
                serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                    .unwrap_or_default(),
            );
        }
        Ok(Index::default())
    }
    fn save(&self, scope: Scope, index: &Index, epoch: u64) -> Result<()> {
        let mut state = self.lock();
        if !state.valid(scope, epoch) {
            return Ok(());
        }
        if matches!(scope, Scope::Temporary(_)) {
            state.temporary.insert(scope, index.clone());
            return Ok(());
        }
        if !self.directory()? {
            fs::create_dir(&self.root).map_err(|e| e.to_string())?
        }
        let bytes = serde_json::to_vec(&index).map_err(|e| e.to_string())?;
        if bytes.len() > 128 * 1024 * 1024 {
            return Err("Vector cache limit reached for this collection.".into());
        }
        write_atomic(&self.path(scope), &bytes)
    }
}
type Span = (Uuid, usize, usize, usize);
pub(crate) type Hit = (f32, Span);
pub(crate) type Hits = Vec<Hit>;
pub(crate) struct Prepared {
    scope: Scope,
    epoch: u64,
    rows: Vec<(Span, String)>,
    vectors: Map,
}
struct Job {
    cache: Arc<Cache>,
    scope: Scope,
}
impl Drop for Job {
    fn drop(&mut self) {
        let mut state = self.cache.lock();
        state.busy.remove(&self.scope);
        state.warming.remove(&self.scope);
    }
}
impl Session {
    pub(crate) fn query_generation(&self) -> (Uuid, u64) {
        (self.run, self.epoch())
    }
    pub(crate) fn epoch(&self) -> u64 {
        self.cache.lock().epoch
    }
    pub(crate) fn queue(&self, scope: Scope) -> (Uuid, u64) {
        let mut state = self.cache.lock();
        let ticket = Uuid::new_v4();
        state.pending.insert(scope, ticket);
        (ticket, state.epoch)
    }
    pub(crate) async fn warm(
        &self,
        scope: Scope,
        (ticket, epoch): (Uuid, u64),
        collect: impl FnOnce() -> Result<Vec<Chunk>> + Send + 'static,
    ) {
        tokio::time::sleep(Duration::from_millis(350)).await;
        loop {
            {
                let mut state = self.cache.lock();
                if state.pending.get(&scope) != Some(&ticket) {
                    return;
                }
                if self.cancel.is_cancelled() || !state.valid(scope, epoch) {
                    state.pending.remove(&scope);
                    return;
                }
                if state.busy.insert(scope) {
                    state.pending.remove(&scope);
                    state.warming.insert(scope);
                    break;
                }
            }
            // An earlier upload or foreground lookup can still be finishing.
            tokio::time::sleep(Duration::from_millis(75)).await;
        }
        let _job = Job {
            cache: self.cache.clone(),
            scope,
        };
        let result = match tokio::task::spawn_blocking(collect).await {
            Ok(Ok(chunks)) if chunks.is_empty() => return,
            Ok(Ok(chunks)) => self.prepare(scope, chunks, epoch, true).await.map(|_| ()),
            _ => return,
        };
        let mut state = self.cache.lock();
        if state.valid(scope, epoch)
            && !self.cancel.is_cancelled()
            && !state.pending.contains_key(&scope)
        {
            state.error = result.err();
        }
    }

    pub(crate) async fn rank(
        &self,
        scope: Scope,
        chunks: Vec<Chunk>,
        query: &str,
        epoch: u64,
    ) -> Option<Hits> {
        if chunks.is_empty() || query.trim().is_empty() {
            return None;
        }
        {
            let mut state = self.cache.lock();
            if !state.valid(scope, epoch) || !state.busy.insert(scope) {
                return None;
            }
        }
        let job = Job {
            cache: self.cache.clone(),
            scope,
        };
        let session = self.clone();
        let query = query.chars().take(400).collect::<String>();
        let task = tokio::spawn(async move {
            let result = session.compute(scope, chunks, query, epoch).await;
            if !session.cancel.is_cancelled() {
                job.cache.lock().error = result.as_ref().err().cloned();
            }
            drop(job);
            result.ok()
        });
        // Cold indexing continues in the background. Keep interactive searches responsive.
        tokio::time::timeout(Duration::from_millis(650), task)
            .await
            .ok()?
            .ok()?
    }
    pub(crate) async fn prepare_bot(&self, scope: Scope, chunks: Vec<Chunk>) -> Option<Prepared> {
        let epoch = self.epoch();
        if !self.cache.lock().busy.insert(scope) {
            return None;
        }
        let _job = Job {
            cache: self.cache.clone(),
            scope,
        };
        let result = self.prepare(scope, chunks, epoch, false).await;
        self.cache.lock().error = result.as_ref().err().cloned();
        result.ok()
    }
    pub(crate) async fn rank_bot(&self, prepared: &Prepared, query: &str) -> Option<Hits> {
        let result = self.similar(prepared, query).await;
        if let Err(e) = &result {
            self.cache.lock().error = Some(e.clone());
        }
        result.ok()
    }
    async fn compute(
        &self,
        scope: Scope,
        chunks: Vec<Chunk>,
        query: String,
        epoch: u64,
    ) -> Result<Hits> {
        let prepared = self.prepare(scope, chunks, epoch, false).await?;
        self.similar(&prepared, &query).await
    }
    async fn prepare(
        &self,
        scope: Scope,
        chunks: Vec<Chunk>,
        epoch: u64,
        background: bool,
    ) -> Result<Prepared> {
        if chunks.is_empty() {
            return Err("No passages available for embedding.".into());
        }
        let mut index = self.cache.load(scope, &mut self.cache.lock())?;
        let temporary = matches!(scope, Scope::Temporary(_));
        if index.profile != self.profile {
            index = Index {
                profile: self.profile.clone(),
                ..Default::default()
            }
        }
        let mut seen = HashSet::new();
        // A header belongs to the embedding input and its content key only.
        // Span coordinates always refer to the unmodified source row.
        fn input(c: &Chunk) -> std::borrow::Cow<'_, str> {
            match &c.header {
                Some(header) => format!("{header}\n{}", c.text).into(),
                None => c.text.as_str().into(),
            }
        }
        let keys: Vec<_> = chunks
            .iter()
            .map(|c| format!("{:x}", Sha256::digest(input(c).as_bytes())))
            .collect();
        let missing: Vec<_> = keys
            .iter()
            .zip(&chunks)
            .filter(|(k, _)| !index.vectors.contains_key(*k) && seen.insert(*k))
            .collect();
        let mut dirty = temporary || !missing.is_empty();
        for batch in missing.chunks(4) {
            if background {
                // Yield between batches to interactive requests in other collections.
                while {
                    let state = self.cache.lock();
                    if state.pending.contains_key(&scope)
                        || self.cancel.is_cancelled()
                        || !state.valid(scope, epoch)
                    {
                        return Err("Indexing interrupted.".into());
                    }
                    state.busy.len() > state.warming.len()
                } {
                    tokio::time::sleep(Duration::from_millis(30)).await;
                }
            }
            if self.cancel.is_cancelled() || !self.cache.lock().valid(scope, epoch) {
                return Err("Indexing interrupted.".into());
            }
            let inputs = batch
                .iter()
                .map(|(_, c)| format!("{}{}", self.prefixes.document, input(c)))
                .collect::<Vec<_>>();
            for ((key, _), v) in batch.iter().zip(
                self.embed(&inputs.iter().map(String::as_str).collect::<Vec<_>>())
                    .await?,
            ) {
                if (index.vectors.len() + 1).saturating_mul(v.len()) > 8_000_000
                    || keys.len().saturating_mul(v.len()) > 8_000_000
                {
                    return Err("Vector limit reached. Select fewer files.".into());
                }
                index.vectors.insert((*key).clone(), v);
            }
        }
        if self.cancel.is_cancelled() || !self.cache.lock().valid(scope, epoch) {
            return Err("Indexing interrupted.".into());
        }
        if matches!(scope, Scope::Bot(_)) {
            let active: HashSet<_> = keys.iter().collect();
            let before = index.vectors.len();
            index.vectors.retain(|k, _| active.contains(k));
            dirty |= before != index.vectors.len();
        }
        let rows = chunks
            .iter()
            .zip(keys)
            .map(|(c, k)| ((c.id, c.section, c.start, c.start + c.text.len()), k))
            .collect();
        if dirty {
            self.cache.save(scope, &index, epoch)?
        }
        // One small collection only. Still score exclusively the selected rows.
        if !temporary
            && !matches!(scope, Scope::Bot(_))
            && index.vectors.len() <= 4096
            && index.vectors.values().map(Vec::len).sum::<usize>() <= 1_000_000
        {
            let mut state = self.cache.lock();
            if state.valid(scope, epoch) {
                state.hot = Some((scope, index.clone()));
            }
        }
        Ok(Prepared {
            scope,
            epoch,
            rows,
            vectors: index.vectors,
        })
    }
    async fn similar(&self, prepared: &Prepared, query: &str) -> Result<Hits> {
        if !self.cache.lock().valid(prepared.scope, prepared.epoch) {
            return Err("Search data changed.".into());
        }
        let q = self
            .embed(&[&format!(
                "{}{}",
                self.prefixes.query,
                query.chars().take(400).collect::<String>()
            )])
            .await?
            .remove(0);
        if !self.cache.lock().valid(prepared.scope, prepared.epoch) || self.cancel.is_cancelled() {
            return Err("Search interrupted.".into());
        }
        let mut scores = Vec::new();
        for (hit, key) in &prepared.rows {
            let v = &prepared.vectors[key];
            if v.len() != q.len() {
                self.cache.forget(prepared.scope)?;
                return Err("Embedding dimensions changed. Retry to rebuild.".into());
            }
            let score = q.iter().zip(v).map(|(a, b)| a * b).sum::<f32>();
            if score.is_finite() && (-1.001..=1.001).contains(&score) {
                scores.push((score, *hit))
            }
        }
        scores.sort_by(|a, b| b.0.total_cmp(&a.0));
        let mut hits = relevant(scores, query.split_whitespace().take(4).count() < 4);
        if hits.len() > 1 {
            let selected: HashSet<_> = hits.iter().map(|h| h.1).collect();
            let vectors = prepared
                .rows
                .iter()
                .filter(|(span, _)| selected.contains(span))
                .map(|(span, key)| (*span, prepared.vectors[key].as_slice()))
                .collect();
            diversify(&mut hits, &vectors);
        }
        Ok(hits)
    }
}

// Greedy maximal marginal relevance. Keep the first hit and penalize only
// close neighbors. Related records with different values must remain eligible.
// Bound the pairwise work to the maximum lookup size and 24 candidates.
fn diversify(hits: &mut [Hit], vectors: &HashMap<Span, &[f32]>) {
    let mut redundancy = vec![0.0_f32; hits.len()];
    for next in 1..hits.len().min(8) {
        let last = vectors[&hits[next - 1].1];
        let mut best = next;
        let mut score = f32::NEG_INFINITY;
        for i in next..hits.len() {
            let similarity = last
                .iter()
                .zip(vectors[&hits[i].1])
                .map(|(a, b)| a * b)
                .sum::<f32>();
            redundancy[i] = redundancy[i].max((similarity - 0.90).max(0.0));
            let value = hits[i].0 - 0.5 * redundancy[i];
            if value > score {
                best = i;
                score = value;
            }
        }
        hits.swap(next, best);
        redundancy.swap(next, best);
    }
}

// Estimate background similarity before taking each parent's maximum. On long
// documents those maxima alone can make a relevant child look ordinary.
fn relevant(mut scores: Hits, terse: bool) -> Hits {
    let Some(&(best, _)) = scores.first() else {
        return scores;
    };
    let median = scores[scores.len() / 2].0;
    let mut sections = HashSet::new();
    scores.retain(|(_, hit)| sections.insert((hit.0, hit.1)));
    let spread = best - median;
    // Scale by the remaining distance to a perfect match. A repeated
    // boilerplate paragraph can lower the median even for an unrelated query.
    // Require separation from competing sections as well as that background.
    let floor = if scores.len() >= 5 {
        let room = (1.0 - median).max(0.001);
        let separation = best - scores[4].0;
        let lead = best - scores[2].0;
        // Terse queries give the encoder little context. For longer questions
        // keep isolated cross-language matches even with low absolute scores.
        let uncertain = if terse {
            // A distinct top pair can carry a short paraphrase, while a
            // broad cluster above boilerplate may just share the same topic.
            // Several parents can all have strong children well above background.
            spread < room * 0.45
                && (spread < room * 0.28 || separation < room * 0.15)
                && lead < room * 0.18
        } else {
            spread < room * 0.09 && best - scores[1].0 < room * 0.035
        };
        if uncertain {
            return vec![];
        }
        median + spread * 0.30
    } else {
        best * 0.85
    };
    scores.truncate(24);
    scores.retain(|(score, _)| *score >= floor && *score > 0.);
    scores
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diverse_evidence_precedes_a_near_duplicate() {
        let span = |n| (Uuid::nil(), n, 0, 1);
        let mut hits = [(0.92, span(1)), (0.91, span(2)), (0.89, span(3))];
        let vectors = HashMap::from([
            (span(1), [1., 0.].as_slice()),
            (span(2), [1., 0.].as_slice()),
            (span(3), [0., 1.].as_slice()),
        ]);
        diversify(&mut hits, &vectors);
        assert_eq!(hits.map(|h| h.1), [span(1), span(3), span(2)]);
    }

    #[test]
    fn flat_neighborhood_abstains_and_isolated_hits_survive() {
        let hits = |scores: [f32; 5]| {
            scores
                .into_iter()
                .enumerate()
                .map(|(i, s)| (s, (Uuid::nil(), i, 0, 1)))
                .collect()
        };
        assert!(relevant(hits([0.89, 0.889, 0.888, 0.887, 0.886]), false).is_empty());
        assert_eq!(
            relevant(hits([0.91, 0.89, 0.78, 0.77, 0.74]), true).len(),
            2
        );
    }
    #[test]
    fn short_queries_require_a_distinct_neighborhood() {
        let rank = |values: [f32; 7]| {
            relevant(
                values
                    .into_iter()
                    .enumerate()
                    .map(|(i, s)| (s, (Uuid::nil(), i, 0, 1)))
                    .collect(),
                true,
            )
        };
        assert!(rank([0.85, 0.84, 0.84, 0.83, 0.83, 0.74, 0.74]).is_empty());
        assert_eq!(rank([0.8, 0.79, 0.75, 0.75, 0.75, 0.75, 0.75]).len(), 2);
        assert_eq!(
            rank([0.64, 0.04, 0.02, -0.05, -0.11, -0.12, -0.13]).len(),
            1
        );
    }

    #[test]
    fn clustered_neighbors_above_repeated_padding_are_not_outliers() {
        let scores = [
            0.81, 0.808, 0.806, 0.804, 0.803, 0.76, 0.76, 0.76, 0.76, 0.76, 0.76,
        ];
        let hits = scores
            .into_iter()
            .enumerate()
            .map(|(i, s)| (s, (Uuid::nil(), i, 0, 1)))
            .collect();
        assert!(relevant(hits, true).is_empty());
    }
    #[test]
    fn background_uses_children_but_each_parent_has_one_vote() {
        let mut scores = Vec::new();
        for section in 1..=5 {
            for value in [0.88, 0.87, 0.72, 0.71, 0.70] {
                scores.push((value, (Uuid::nil(), section, 0, 10)));
            }
        }
        scores.sort_by(|a: &Hit, b| b.0.total_cmp(&a.0));
        let hits = relevant(scores, true);
        assert_eq!(hits.len(), 5);
        assert!(hits.iter().all(|(value, _)| *value == 0.88));
    }
    #[test]
    fn invalidation_rejects_late_writes_and_never_persists_temporary_data() {
        let dir = tempfile::tempdir().unwrap();
        let cache = Cache::new(dir.path().into());
        let id = Uuid::new_v4();
        cache
            .save(Scope::Temporary(id), &Index::default(), 0)
            .unwrap();
        assert!(!cache.root.exists());
        for scope in [Scope::Chat(id), Scope::Project(id), Scope::Bot(id)] {
            cache.save(scope, &Index::default(), 0).unwrap();
        }
        cache.clear(Group::Chats).unwrap();
        cache.save(Scope::Chat(id), &Index::default(), 0).unwrap();
        assert!(!cache.path(Scope::Chat(id)).exists());
        assert!(cache.lock().temporary.is_empty());
        assert_eq!(cache.entries().unwrap().len(), 2);
        cache.forget(Scope::Project(id)).unwrap();
        assert!(cache.path(Scope::Bot(id)).exists());
    }
}
