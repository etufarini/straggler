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
    let pdf = std::env::var_os("STRAGGLER_TEST_PDF").map(PathBuf::from);
    let paired = std::env::var("STRAGGLER_PAIRS").as_deref() == Ok("yes");
    let mut cases = Vec::new();
    let mut save = |source: &str| {
        let i = ids.len();
        let path = f._directory.path().join(format!("document-{i}.txt"));
        let padding = if i % 3 == 0 {
            "General administrative notes.\n".repeat(143)
        } else {
            String::new()
        };
        fs::write(&path, format!("{padding}\n{source}\n{padding}")).unwrap();
        let saved = runtime.history.add_attachment(chat.id, &path).unwrap();
        let id = saved
            .attachments
            .iter()
            .find(|a| a.name == format!("document-{i}.txt"))
            .unwrap()
            .id;
        ids.push(id);
        id
    };
    if let Some(path) = &pdf {
        let saved = runtime.history.add_attachment(chat.id, path).unwrap();
        ids.push(saved.attachments[0].id);
    } else if paired {
        for (pair, block) in include_str!("retrieval-pairs.txt")
            .trim()
            .split("\n\n")
            .enumerate()
        {
            let mut rows = block.lines();
            let docs = [(); 2].map(|_| {
                let (text, key) = rows.next().unwrap().split_once('|').unwrap();
                assert!(text.contains(key));
                (save(text), key)
            });
            for (group, row) in rows.enumerate() {
                let queries: Vec<_> = row.split('|').collect();
                assert_eq!(queries.len(), [3, 3, 3, 2, 2, 2, 5][group]);
                for (i, q) in queries.into_iter().enumerate() {
                    let targets = match group {
                        5 => docs.to_vec(),
                        6 => vec![],
                        _ => vec![docs[i % 2]],
                    };
                    cases.push((pair >= 5, q.replace('~', "\n"), targets));
                }
            }
        }
        assert_eq!(cases.len(), 200);
    } else {
        for (i, line) in include_str!("retrieval.tsv").lines().enumerate() {
            let parts: Vec<_> = line.split('|').collect();
            assert_eq!(parts.len(), 6);
            let id = save(parts[0]);
            for q in &parts[2..] {
                cases.push((i >= 8, q.to_string(), vec![(id, parts[1])]));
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
            cases.push((i >= 4, q.to_owned(), vec![]))
        }
        assert_eq!(cases.len(), 72);
    }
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
        let lookup = |q, comparison| {
            runtime.retrieve(
                chat.id,
                Some(false),
                q,
                512,
                Some(
                    serde_json::from_value(
                        json!({"mode":if comparison {"compare"} else {"lookup"},"fileIds":ids}),
                    )
                    .unwrap(),
                ),
            )
        };
        if enhanced {
            ready().await;
        }
        if pdf.is_some() {
            for query in std::env::var("STRAGGLER_TEST_QUERY").unwrap().lines() {
                for pass in 0..=usize::from(enhanced) {
                    let now = std::time::Instant::now();
                    let selection =
                        serde_json::from_value(json!({"mode":"lookup","fileIds":ids})).unwrap();
                    let (hits, used) = runtime
                        .lookup_files(chat.id, Some(false), query, 1024, Some(selection))
                        .await
                        .unwrap();
                    eprintln!(
                        "enhanced={enhanced} pass={pass} used={used} lookup_ms={} pages={:?}",
                        now.elapsed().as_millis(),
                        hits.iter().map(|h| h.page).collect::<Vec<_>>()
                    );
                    if enhanced {
                        ready().await;
                    }
                }
            }
            continue;
        }
        lookup("warmup", false).await.unwrap();
        if enhanced {
            ready().await;
        }
        for holdout in [false, true] {
            if paired && holdout && std::env::var("STRAGGLER_FINAL").as_deref() != Ok("yes") {
                continue;
            }
            let mut singles = 0;
            let mut positives = 0;
            let mut first = 0;
            let mut reciprocal = 0.0;
            let mut top = 0;
            let mut evidence = 0;
            let mut false_hits = 0;
            let mut times = vec![];
            for (_, query, expected) in cases.iter().filter(|c| c.0 == holdout) {
                let start = std::time::Instant::now();
                let hits = lookup(query, expected.len() == 2).await.unwrap();
                times.push(start.elapsed().as_micros());
                if enhanced {
                    let s = status().await;
                    assert_eq!(s["phase"], "ready");
                    assert_eq!(s["error"], Value::Null);
                    assert_eq!(s["lastFallback"], false);
                    assert!(s["sizes"]["chats"].as_u64().unwrap() > 0);
                }
                if expected.is_empty() {
                    false_hits += usize::from(!hits.is_empty());
                    if enhanced && !holdout && !hits.is_empty() {
                        println!("Unrelated hit {query:?}");
                    }
                    continue;
                }
                positives += 1;
                if let [(id, _)] = expected.as_slice() {
                    singles += 1;
                    if let Some(rank) = hits.iter().position(|p| p.file_id == *id) {
                        reciprocal += 1.0 / (rank + 1) as f64;
                        first += usize::from(rank == 0);
                    }
                }
                let found = expected
                    .iter()
                    .all(|(id, _)| hits.iter().take(3).any(|p| p.file_id == *id));
                if enhanced && !holdout && !found {
                    println!("Development miss {query:?} with {} excerpts", hits.len());
                }
                top += usize::from(found);
                evidence += usize::from(expected.iter().all(|(id, key)| {
                    hits.iter()
                        .any(|p| p.file_id == *id && p.text.contains(key))
                }));
            }
            times.sort();
            let negatives = times.len() - positives;
            println!("enhanced={enhanced} holdout={holdout} first={first}/{singles} top3={top}/{positives} evidence={evidence}/{positives} negative_hits={false_hits}/{negatives} mrr={:.3} median_us={}",reciprocal/singles as f64,times[times.len()/2]);
        }
    }
    runtime.shutdown().unwrap();
}
