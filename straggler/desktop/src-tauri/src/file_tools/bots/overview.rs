// Derive facts from the saved rows so older bots and offline edits stay usable.
use super::*;

#[derive(Serialize)]
struct Fact {
    label: String,
    sources: Vec<Uuid>,
}

fn ranked(groups: BTreeMap<String, Vec<Uuid>>) -> Vec<Fact> {
    let mut facts: Vec<_> = groups
        .into_iter()
        .map(|(label, sources)| Fact { label, sources })
        .collect();
    facts.sort_by_key(|f| std::cmp::Reverse(f.sources.len()));
    facts
}

// Only unambiguous amounts with explicit currency codes. Never infer a
// currency from a symbol or silently treat a thousands separator as decimal.
fn amount(raw: &str) -> Option<(String, i128)> {
    let mut parts = raw.split_whitespace();
    let (a, b) = (parts.next()?, parts.next()?);
    if parts.next().is_some() {
        return None;
    }
    let (currency, value) = if a.starts_with(char::is_alphabetic) {
        (a, b)
    } else {
        (b, a)
    };
    if currency.len() != 3 || !currency.bytes().all(|c| c.is_ascii_uppercase()) {
        return None;
    }
    let unsigned = value.strip_prefix('-').unwrap_or(value);
    let (whole, fraction) = unsigned.split_once(['.', ',']).unwrap_or((unsigned, "00"));
    if whole.len() > 18
        || !whole.bytes().all(|c| c.is_ascii_digit())
        || fraction.len() != 2
        || !fraction.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let cents = whole.parse::<i128>().ok()? * 100 + fraction.parse::<i128>().ok()?;
    Some((
        currency.into(),
        if unsigned == value { cents } else { -cents },
    ))
}

fn invoices(rows: &[Record]) -> Vec<Fact> {
    let mut sums = BTreeMap::<String, (i128, Vec<Uuid>)>::new();
    let mut matches = BTreeMap::<_, Vec<Uuid>>::new();
    let mut missing = vec![];
    let mut suppliers = BTreeMap::<String, Vec<Uuid>>::new();
    for record in rows {
        let r = &record.row;
        if matches!(r.status.as_str(), "Skipped" | "Excluded") {
            continue;
        }
        let fields = &r.values;
        let parsed = fields.get("Total").and_then(|v| amount(v));
        if let (Some((currency, cents)), Some(supplier), Some(date), "Done" | "Reviewed") = (
            parsed,
            fields.get("Supplier"),
            fields.get("Date"),
            r.status.as_str(),
        ) {
            let (total, ids) = sums.entry(currency.clone()).or_default();
            *total += cents;
            ids.push(r.id);
            suppliers.entry(supplier.clone()).or_default().push(r.id);
            matches
                .entry((supplier.to_lowercase(), date, currency, cents))
                .or_default()
                .push(r.id);
        } else {
            missing.push(r.id);
        }
    }
    let mut facts: Vec<_> = sums
        .into_iter()
        .map(|(code, (sum, sources))| Fact {
            label: format!(
                "Total · {code} {}{}.{:02}",
                if sum < 0 { "-" } else { "" },
                sum.abs() / 100,
                sum.abs() % 100
            ),
            sources,
        })
        .collect();
    if !missing.is_empty() {
        facts.push(Fact {
            label: "Excluded from totals · review amount, currency or missing fields".into(),
            sources: missing,
        });
    }
    for sources in matches.into_values().filter(|v| v.len() > 1) {
        facts.push(Fact {
            label: "Possible duplicate · same supplier, date and amount (included in totals)"
                .into(),
            sources,
        });
    }
    facts.extend(ranked(suppliers));
    facts
}

fn deadlines(rows: &[Record]) -> Vec<Fact> {
    let mut facts = vec![];
    for record in rows {
        let r = &record.row;
        if matches!(r.status.as_str(), "Skipped" | "Excluded") {
            continue;
        }
        let date = r
            .values
            .get("Deadline")
            .map(String::as_str)
            .unwrap_or("Date missing");
        let iso = date.len() == 10
            && date.bytes().enumerate().all(|(i, c)| {
                if i == 4 || i == 7 {
                    c == b'-'
                } else {
                    c.is_ascii_digit()
                }
            });
        let mut label = if iso {
            date.to_owned()
        } else {
            format!("Check date · {date}")
        };
        for key in ["Counterparty", "Notice"] {
            if let Some(value) = r.values.get(key) {
                label.push_str(" · ");
                label.push_str(value);
            }
        }
        facts.push(Fact {
            label,
            sources: vec![r.id],
        });
    }
    facts.sort_by(|a, b| a.label.cmp(&b.label));
    facts
}

impl Bot {
    pub(super) fn overview(&self) -> Value {
        let mut topics = BTreeMap::<String, Vec<Uuid>>::new();
        let mut pairs = BTreeMap::<_, Vec<Uuid>>::new();
        for r in self
            .rows
            .iter()
            .map(|record| &record.row)
            .filter(|r| !matches!(r.status.as_str(), "Skipped" | "Excluded"))
        {
            let mut tags: Vec<_> = r.groups.iter().collect();
            tags.sort();
            tags.dedup();
            for (i, t) in tags.iter().enumerate() {
                topics.entry((*t).clone()).or_default().push(r.id);
                if self.kind != Kind::Privacy {
                    for other in &tags[i + 1..] {
                        pairs.entry((*t, *other)).or_default().push(r.id);
                    }
                }
            }
        }
        let mut connections: Vec<_> = pairs.into_iter().filter(|(_, ids)| ids.len() > 1).collect();
        connections.sort_by_key(|(_, ids)| std::cmp::Reverse(ids.len()));
        let connections: Vec<_> = connections
            .into_iter()
            .take(6)
            .map(|((a, b), ids)| json!({"label":format!("{a} + {b}"),"sources":ids}))
            .collect();
        let facts = match self.kind {
            Kind::Invoice => invoices(&self.rows),
            Kind::Contract => deadlines(&self.rows),
            _ => vec![],
        };
        json!({"topics":ranked(topics),"connections":connections,"facts":facts})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn invoice(total: &str) -> Record {
        Record {
            path: String::new(),
            hash: String::new(),
            context_hash: None,
            knowledge_hash: None,
            incomplete: false,
            row: Row {
                id: Uuid::new_v4(),
                status: "Done".into(),
                values: BTreeMap::from([
                    ("Supplier".into(), "Example".into()),
                    ("Date".into(), "2026-01-03".into()),
                    ("Total".into(), total.into()),
                ]),
                ..Default::default()
            },
        }
    }
    #[test]
    fn totals_separate_units_and_surface_duplicates_and_omissions() {
        let facts = invoices(&["EUR 0.10", "EUR 0,10", "USD 10.00", "$3"].map(invoice));
        assert_eq!(facts[0].label, "Total · EUR 0.20");
        assert_eq!(facts[1].label, "Total · USD 10.00");
        assert_eq!(facts[2].sources.len(), 1);
        assert!(facts[3].label.starts_with("Possible duplicate"));
        assert_eq!(facts[3].sources, facts[0].sources);
    }
    #[test]
    fn amounts_require_explicit_units_and_unambiguous_decimals() {
        assert_eq!(amount("EUR -0,25"), Some(("EUR".into(), -25)));
        assert_eq!(amount("42 USD"), Some(("USD".into(), 4200)));
        for input in [
            "$2",
            "EUR 1,000",
            "USD 1.2.3",
            "USD 1 USD",
            "USD 1e5",
            "EUR 1,000.00",
            "EUR +1",
        ] {
            assert!(amount(input).is_none());
        }
    }
}
