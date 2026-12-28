use super::*;
use serde_json::{json, Value};
use straggler_desktop::embedding::Action;

#[tokio::test]
#[ignore = "manual file retrieval diagnostic with optional local embedding GGUF"]
async fn file_search_quality() {
    let mut f = Fixture::new();
    let model = std::env::var_os("STRAGGLER_TEST_EMBEDDING").map(PathBuf::from);
    if let Some(path) = &model {
        assert!(path.is_absolute() && path.is_file());
        let vars = &mut f.environment.variables;
        vars.insert(
            "STRAGGLER_LLAMA_CPP_DIR".into(),
            std::env::var_os("STRAGGLER_TEST_BACKEND").expect("Set the llama.cpp folder"),
        );
        vars.insert(
            "STRAGGLER_MODELS_DIR".into(),
            path.parent().unwrap().as_os_str().to_owned(),
        );
    }
    let runtime = f.runtime();
    let chat = stored_chat(&runtime);
    let mut ids = Vec::new();
    let mut cases = Vec::new();
    for (i, line) in include_str!("retrieval.tsv").lines().enumerate() {
        let parts: Vec<_> = line.split('|').collect();
        assert_eq!(parts.len(), 6);
        let path = f._directory.path().join(format!("document-{i}.txt"));
        let padding = if i % 3 == 0 {
            "General administrative notes.\n".repeat(143)
        } else {
            String::new()
        };
        fs::write(&path, format!("{padding}\n{}\n{padding}", parts[0])).unwrap();
        let saved = runtime.history.add_attachment(chat.id, &path).unwrap();
        let id = saved
            .attachments
            .iter()
            .find(|a| a.name == format!("document-{i}.txt"))
            .unwrap()
            .id;
        ids.push(id);
        for query in &parts[2..] {
            cases.push((i >= 8, *query, Some((id, parts[1]))))
        }
    }
    for (i, q) in [
        "password wifi",
        "lunar eclipse",
        "prezzo del caffè",
        "opening hours for the swimming pool",
        "prescription renewal",
        "quanto dura il congedo parentale",
        "flight cancellation fee",
        "rimborso odontoiatrico",
    ]
    .into_iter()
    .enumerate()
    {
        cases.push((i >= 4, q, None))
    }
    assert_eq!(cases.len(), 72);
    for enhanced in [false, true] {
        if enhanced {
            let Some(path) = &model else { break };
            runtime.file_search(serde_json::from_value(json!({"action":"configure","settings":{"enhanced":true,"model":path,"device":"CPU"}})).unwrap()).await.unwrap();
            runtime.file_search(Action::Start).await.unwrap();
        }
        let status = || async {
            serde_json::to_value(runtime.file_search(Action::Status).await.unwrap()).unwrap()
        };
        let ready = || async {
            tokio::time::timeout(Duration::from_secs(130), async {
                loop {
                    let s = status().await;
                    assert_eq!(s["error"], Value::Null);
                    if s["phase"] == "ready" && s["indexing"] == false {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            })
            .await
            .unwrap()
        };
        let lookup = |q| {
            runtime.retrieve(
                chat.id,
                Some(false),
                q,
                512,
                Some(serde_json::from_value(json!({"mode":"lookup","fileIds":ids})).unwrap()),
            )
        };
        if enhanced {
            ready().await;
        }
        lookup("warmup").await.unwrap();
        if enhanced {
            ready().await;
        }
        for holdout in [false, true] {
            let mut first = 0;
            let mut reciprocal = 0.0;
            let mut top = 0;
            let mut evidence = 0;
            let mut false_hits = 0;
            let mut times = vec![];
            for (_, query, expected) in cases.iter().filter(|c| c.0 == holdout) {
                let start = std::time::Instant::now();
                let hits = lookup(query).await.unwrap();
                times.push(start.elapsed().as_micros());
                if enhanced {
                    let s = status().await;
                    assert_eq!(s["phase"], "ready");
                    assert_eq!(s["error"], Value::Null);
                    assert_eq!(s["lastFallback"], false);
                    assert!(s["sizes"]["chats"].as_u64().unwrap() > 0);
                }
                if let Some((id, key)) = expected {
                    if let Some(rank) = hits.iter().position(|p| p.file_id == *id) {
                        reciprocal += 1.0 / (rank + 1) as f64;
                    }
                    if enhanced && !holdout && !hits.iter().take(3).any(|p| p.file_id == *id) {
                        println!("Development miss {query:?} with {} excerpts", hits.len());
                    }
                    first += usize::from(hits.first().is_some_and(|p| p.file_id == *id));
                    top += usize::from(hits.iter().take(3).any(|p| p.file_id == *id));
                    evidence += usize::from(
                        hits.iter()
                            .any(|p| p.file_id == *id && p.text.contains(key)),
                    );
                } else {
                    false_hits += usize::from(!hits.is_empty())
                }
            }
            times.sort();
            println!("enhanced={enhanced} holdout={holdout} first={first}/32 top3={top}/32 evidence={evidence}/32 negative_hits={false_hits}/4 mrr={:.3} median_us={}",reciprocal/32.0,times[times.len()/2]);
        }
    }
    runtime.shutdown().unwrap();
}
