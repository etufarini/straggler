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
