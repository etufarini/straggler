use super::*;

// Local quality and cost diagnostic. No external files or running model.
#[test]
#[ignore = "manual retrieval benchmark"]
fn retrieval_benchmark() {
    let chat = Uuid::nil();
    let files: Vec<_> = [
        (
            "termini.txt",
            format!("{}Disdetta entro 30 giorni.", "Introduzione. ".repeat(170)),
        ),
        (
            "notes.md",
            format!(
                "{}\n# Warranty\nCoverage lasts 24 months.",
                "Initial notes. ".repeat(120)
            ),
        ),
        (
            "engine.rs",
            format!("{}fn load_model_v2() {{}}", "// input buffer\n".repeat(90)),
        ),
        (
            "noise.txt",
            format!("late {} payment", "standard ".repeat(120)),
        ),
        (
            "terms.txt",
            "A late payment incurs interest after 14 days.".into(),
        ),
        (
            "version.txt",
            "Release 2.4.17 fixes the display issue.".into(),
        ),
        ("other.txt", "Tasks 2, 4 and 17 are closed.".into()),
        ("agenda.txt", "Riunione martedì a Torino.".to_owned()),
        ("codes.txt", "Invoice 73198 reflects credit.".to_owned()),
        (
            "policy.txt",
            "The researcher was studying the migrations of birds near the river. ".repeat(64),
        ),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (name, text))| crate::attachments::Attachment {
        id: Uuid::from_u128(i as u128 + 1),
        name: name.into(),
        extension: name.split('.').next_back().unwrap().into(),
        size: text.len() as u64,
        text,
        image: None,
    })
    .collect();
    let mut index = AttachmentIndex::default();
    let started = std::time::Instant::now();
    index.search(chat, &files, "warmup", 100).unwrap();
    let build = started.elapsed();
    let started = std::time::Instant::now();
    let mut hits = 0;
    let mut first = 0;
    let mut chars = 0;
    let mut relevant_bytes = 0;
    let mut other_bytes = 0;
    let cases = [
        ("disdetta", "30 giorni"),
        ("warranty", "24 months"),
        ("load_model_v2", "load_model_v2"),
        ("agenda.txt", "Torino"),
        ("73198", "credit"),
        ("migration", "migrations"),
        ("late payment", "interest"),
        ("2.4.17", "display issue"),
    ];
    let mut reciprocal = 0.0;
    for (query, expected) in cases {
        let answers = index.search(chat, &files, query, 96).unwrap();
        let rank = answers
            .iter()
            .position(|answer| answer.text.contains(expected));
        for answer in &answers {
            if answer.text.contains(expected) {
                relevant_bytes += answer.text.len();
            } else {
                other_bytes += answer.text.len();
            }
        }
        println!("{query} rank {:?}", rank.map(|i| i + 1));
        if let Some(i) = rank {
            reciprocal += 1.0 / (i + 1) as f64;
        }
        hits += usize::from(rank.is_some());
        first += usize::from(rank == Some(0));
        chars += answers
            .iter()
            .map(|answer| answer.text.chars().count())
            .sum::<usize>();
    }
    let unrelated = index.search(chat, &files, "xyzzynonexistent", 96).unwrap();
    println!(
        "MRR={:.3} unrelated hits={}",
        reciprocal / cases.len() as f64,
        unrelated.len()
    );
    println!(
        "Estimated excerpt tokens (UTF-8 bytes / 4): with evidence {}, without evidence {}",
        relevant_bytes.div_ceil(4),
        other_bytes.div_ceil(4)
    );
    println!(
        "hits={hits}/{} first={first} excerpt_chars={chars} warmup={build:?} queries={:?}",
        cases.len(),
        started.elapsed()
    );
}

// Exercise the actual immutable per-run bot index without a generative model.
// Each size starts with a distinct owner, then changes one reference.
#[tokio::test]
#[ignore = "manual bot corpus scaling diagnostic"]
async fn reference_scaling() {
    use crate::{
        configuration::environment::Environment,
        embedding::{Action, Scope},
        Runtime,
    };
    use serde_json::json;
    use std::time::{Duration, Instant};
    let dir = tempfile::tempdir().unwrap();
    let mut vars =
        std::collections::BTreeMap::from([("HOME".into(), dir.path().as_os_str().to_owned())]);
    let model = std::env::var_os("STRAGGLER_TEST_EMBEDDING").map(std::path::PathBuf::from);
    if let Some(path) = &model {
        assert!(path.is_absolute() && path.is_file());
        vars.insert(
            "STRAGGLER_MODELS_DIR".into(),
            path.parent().unwrap().as_os_str().to_owned(),
        );
        vars.insert(
            "STRAGGLER_LLAMA_CPP_DIR".into(),
            std::env::var_os("STRAGGLER_TEST_BACKEND").expect("Set llama.cpp folder"),
        );
    }
    let runtime = Runtime::new(
        Environment::from_variables(vars, None).unwrap(),
        dir.path().join("data"),
    )
    .unwrap();
    if let Some(path) = &model {
        runtime.file_search(serde_json::from_value(json!({"action":"configure","settings":{"enhanced":true,"model":path,"device":"CPU"}})).unwrap()).await.unwrap();
        runtime.file_search(Action::Start).await.unwrap();
        tokio::time::timeout(Duration::from_secs(130), async {
            loop {
                let status =
                    serde_json::to_value(runtime.file_search(Action::Status).await.unwrap())
                        .unwrap();
                assert!(status["error"].is_null(), "{status}");
                if status["phase"] == "ready" {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .unwrap();
    }
    let session = runtime.embedding.session(None);
    assert_eq!(session.is_some(), model.is_some());
    for count in [20, 100, 500, 1000, 2000] {
        let id = Uuid::new_v4();
        let scope = Scope::Bot(id);
        let mut files: Vec<_> = (0..count)
            .map(|i| {
                (
                    format!("note-{i}.txt"),
                    format!("Shipping route ROUTE-{i} has its collection point on level {i}."),
                )
            })
            .collect();
        let start = Instant::now();
        let index = ReferenceIndex::new(files.clone()).unwrap();
        let lookup = |q: String| {
            let index = &index;
            let session = session.as_ref();
            async move {
                let (hits, used) = index.search(id, &q, session, scope).await.unwrap();
                assert_eq!(used, session.is_some());
                hits
            }
        };
        lookup("collection point".into()).await;
        let cold = start.elapsed();
        let mut warm = vec![];
        let mut cached = vec![];
        for i in 0..20 {
            let target = i * count / 20;
            let query = format!("ROUTE-{target}");
            for samples in [&mut warm, &mut cached] {
                let now = Instant::now();
                let hits = lookup(query.clone()).await;
                samples.push(now.elapsed().as_micros());
                assert_eq!(hits[0].name, files[target].0);
            }
        }
        warm.sort();
        cached.sort();
        drop(index);
        files[0].1 = "Updated shipping route ROUTE-0.".into();
        let now = Instant::now();
        let changed = ReferenceIndex::new(files).unwrap();
        let (hits, used) = changed
            .search(id, "ROUTE-0", session.as_ref(), scope)
            .await
            .unwrap();
        assert_eq!(used, session.is_some());
        assert!(hits[0].text.contains("Updated"));
        let update = now.elapsed();
        let status =
            serde_json::to_value(runtime.file_search(Action::Status).await.unwrap()).unwrap();
        println!("files={count} cold_ms={} median_us={} p95_us={} repeat_us={} update_ms={} vector_bytes={}",cold.as_millis(),warm[9].midpoint(warm[10]),warm[18],cached[9].midpoint(cached[10]),update.as_millis(),status["sizes"]["bots"]);
        runtime.embedding.forget(scope).unwrap();
    }
    runtime.shutdown().unwrap();
}
