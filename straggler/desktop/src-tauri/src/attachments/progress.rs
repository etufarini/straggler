//! An import runs synchronously on one blocking worker. Only that worker can
//! publish progress. IPC knows the random request ID, never a path or text.
use super::*;
use std::{
    cell::RefCell,
    sync::{Arc, LazyLock, Mutex},
};

#[derive(Default, Serialize, Clone, Copy)]
pub struct Progress {
    page: u32,
    total: u32,
    stopping: bool,
    saving: bool,
}
type Job = Arc<Mutex<Progress>>;
static JOBS: LazyLock<Mutex<HashMap<Uuid, Job>>> = LazyLock::new(Default::default);
thread_local! {static ACTIVE:RefCell<Option<Job>>=const{RefCell::new(None)};}
const UNAVAILABLE: &str = "Import status is unavailable.";

pub struct Import(Uuid);
impl Import {
    pub fn begin(id: Option<Uuid>) -> Result<Self> {
        let id = id.unwrap_or_else(Uuid::new_v4);
        let mut jobs = JOBS.lock().map_err(|_| UNAVAILABLE)?;
        if jobs.contains_key(&id) || ACTIVE.with_borrow(Option::is_some) {
            return Err("This import is already active.".into());
        }
        let job = Job::default();
        jobs.insert(id, job.clone());
        ACTIVE.replace(Some(job));
        Ok(Self(id))
    }
}
impl Drop for Import {
    fn drop(&mut self) {
        ACTIVE.replace(None);
        if let Ok(mut jobs) = JOBS.lock() {
            jobs.remove(&self.0);
        }
    }
}
pub fn status(id: Uuid, stop: bool) -> Result<Option<Progress>> {
    let jobs = JOBS.lock().map_err(|_| UNAVAILABLE)?;
    let Some(job) = jobs.get(&id) else {
        return Ok(None);
    };
    let mut progress = job.lock().map_err(|_| UNAVAILABLE)?;
    progress.stopping |= stop && !progress.saving;
    Ok(Some(*progress))
}
pub(super) fn finish() -> Result<()> {
    ACTIVE.with_borrow(|job| {
        if let Some(job) = job {
            let mut progress = job.lock().map_err(|_| UNAVAILABLE)?;
            if progress.stopping {
                return Err("Import cancelled.".into());
            }
            progress.saving = true;
        }
        Ok(())
    })
}
pub(super) fn update(page: u32, total: u32) -> Result<()> {
    ACTIVE.with_borrow(|job| {
        if let Some(job) = job {
            let mut progress = job.lock().map_err(|_| UNAVAILABLE)?;
            if progress.stopping {
                return Err("Import cancelled.".into());
            }
            progress.page = page;
            if total > 0 {
                progress.total = total;
            }
        }
        Ok(())
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancellation_is_scoped_and_progress_is_removed() {
        let id = Uuid::new_v4();
        let other = Uuid::new_v4();
        let job = Import::begin(Some(id)).unwrap();
        assert!(status(other, true).unwrap().is_none());
        update(2, 7).unwrap();
        assert_eq!(status(id, false).unwrap().unwrap().page, 2);
        status(id, true).unwrap();
        assert!(update(3, 0).is_err());
        drop(job);
        assert!(status(id, false).unwrap().is_none());
        assert!(update(1, 1).is_ok());
    }
}
