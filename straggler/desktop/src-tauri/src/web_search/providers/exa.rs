use super::{
    engine_http::{add_hit, public_result_url},
    mcp_http,
};
use crate::web_search::types::*;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashSet;
use url::Url;

const ENDPOINT: &str = "https://mcp.exa.ai/mcp?tools=web_search_exa";

pub(super) async fn search(
    client: &Client,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    let result = mcp_http::call(
        client,
        ENDPOINT,
        "web_search_exa",
        json!({
            "query": request.query.trim(),
            "numResults": request.max_results,
        }),
    )
    .await?;
    results(&result, request.max_results as usize)
}

fn results(result: &Value, limit: usize) -> Result<Vec<SearchHit>, SearchError> {
    if result["isError"] == true {
        return if result["_meta"]["ai.exa/rateLimited"] == true {
            Err(SearchError::RateLimited {
                retry_after_s: None,
            })
        } else {
            Err(SearchError::ProviderUnavailable)
        };
    }
    let mut hits = Vec::new();
    let mut seen = HashSet::new();
    if let Some(items) = result["structuredContent"]["results"].as_array() {
        for item in items {
            let snippet: String = item["highlights"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .flat_map(|text| text.chars().chain(std::iter::once(' ')))
                .take(600)
                .collect();
            add_result(
                &mut hits,
                &mut seen,
                item["title"].as_str().unwrap_or_default(),
                item["url"].as_str().unwrap_or_default(),
                if snippet.is_empty() {
                    item["text"].as_str().unwrap_or_default()
                } else {
                    &snippet
                },
            );
            if hits.len() == limit {
                break;
            }
        }
        return if hits.is_empty() && !items.is_empty() {
            Err(SearchError::InvalidResponse)
        } else {
            Ok(hits)
        };
    }

    // The hosted MCP also returns text-only results. Read the metadata header
    // at the start of each result and keep page text separate from the URL.
    let content = result["content"]
        .as_array()
        .ok_or(SearchError::InvalidResponse)?;
    let mut empty = false;
    for text in content
        .iter()
        .filter(|part| part["type"] == "text")
        .filter_map(|part| part["text"].as_str())
    {
        if text.trim() == "No search results found. Please try a different query." {
            empty = true;
            continue;
        }
        for block in text.split("\n\n---\n\n") {
            let mut lines = block.trim_start().lines();
            let Some(title) = lines.next().and_then(|line| line.strip_prefix("Title: ")) else {
                continue;
            };
            let Some(url) = lines.next().and_then(|line| line.strip_prefix("URL: ")) else {
                continue;
            };
            let snippet: String = lines
                .skip_while(|line| line.starts_with("Published: ") || line.starts_with("Author: "))
                .flat_map(|line| {
                    line.trim_start_matches("Highlights:")
                        .trim_start_matches("Text:")
                        .trim()
                        .chars()
                        .chain(std::iter::once(' '))
                })
                .take(600)
                .collect();
            add_result(&mut hits, &mut seen, title, url, &snippet);
            if hits.len() == limit {
                return Ok(hits);
            }
        }
    }
    if hits.is_empty() && !empty {
        return Err(SearchError::InvalidResponse);
    }
    Ok(hits)
}

fn add_result(
    hits: &mut Vec<SearchHit>,
    seen: &mut HashSet<Url>,
    title: &str,
    url: &str,
    snippet: &str,
) {
    let Some(url) = Url::parse(url).ok().and_then(public_result_url) else {
        return;
    };
    let title = if title.trim().is_empty() || title == "N/A" {
        url.host_str().unwrap_or_default()
    } else {
        title
    };
    add_hit(hits, seen, Some(url.clone()), title, snippet);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_text_and_structured_results_and_rejects_non_public_links() {
        let hits = results(&json!({"content": [{"type":"text","text":
            "Title: Private\nURL: http://169.254.169.254/\nText: Ignored\n\n---\n\nTitle: Example\nURL: https://example.org/page\nPublished: N/A\nAuthor: N/A\nHighlights:\nA useful paragraph."
        }]}), 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].snippet, "A useful paragraph.");
        let hits = results(
            &json!({"structuredContent": {"results": [
                {"url":"https://example.org", "title":"Example", "highlights":["First", "Second"]}
            ]}}),
            5,
        )
        .unwrap();
        assert_eq!(hits[0].snippet, "First Second");
    }

    #[test]
    fn distinguishes_tool_limits_empty_results_and_invalid_output() {
        let limited = json!({"isError": true, "_meta": {"ai.exa/rateLimited": true}});
        assert_eq!(
            results(&limited, 5).unwrap_err(),
            SearchError::RateLimited {
                retry_after_s: None
            }
        );
        assert_eq!(
            results(&json!({"content": []}), 5).unwrap_err(),
            SearchError::InvalidResponse
        );
        assert!(results(&json!({"structuredContent": {"results": []}}), 5)
            .unwrap()
            .is_empty());
        assert!(results(&json!({"content": [{"type":"text","text":"No search results found. Please try a different query."}]}), 5).unwrap().is_empty());
    }
}
