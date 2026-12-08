use super::engine_http::{add_hit, check_status, network_error, public_result_url, read_body};
use crate::web_search::types::*;
use reqwest::Client;
use serde_json::{json, Value};
use std::collections::HashSet;
use url::Url;

const ENDPOINT: &str = "https://api.keenable.ai/v1/search/public";

pub(super) async fn search(
    client: &Client,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    search_at(client, ENDPOINT, request).await
}

async fn search_at(
    client: &Client,
    endpoint: &str,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    let response = client
        .post(endpoint)
        .header("X-Keenable-Title", "Straggler")
        .json(&json!({
            "query": request.query.trim(),
            "max_results": request.max_results,
        }))
        .send()
        .await
        .map_err(network_error)?;
    check_status(&response)?;
    let body = read_body(response, "application/json").await?;
    let data = serde_json::from_slice(&body).map_err(|_| SearchError::InvalidResponse)?;
    results(&data, request.max_results as usize)
}

fn results(data: &Value, limit: usize) -> Result<Vec<SearchHit>, SearchError> {
    let items = data["results"]
        .as_array()
        .ok_or(SearchError::InvalidResponse)?;
    let mut hits = Vec::new();
    let mut seen = HashSet::new();
    for item in items {
        let Some(url) = item["url"]
            .as_str()
            .and_then(|url| Url::parse(url).ok())
            .and_then(public_result_url)
        else {
            continue;
        };
        let title = item["title"]
            .as_str()
            .filter(|title| !title.trim().is_empty())
            .unwrap_or_else(|| url.host_str().unwrap_or_default());
        let snippet = item["snippet"]
            .as_str()
            .filter(|text| !text.trim().is_empty())
            .or_else(|| item["description"].as_str())
            .unwrap_or_default();
        add_hit(&mut hits, &mut seen, Some(url.clone()), title, snippet);
        if hits.len() == limit {
            break;
        }
    }
    if hits.is_empty() && !items.is_empty() {
        return Err(SearchError::InvalidResponse);
    }
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        time::Duration,
    };

    #[tokio::test]
    async fn anonymous_search_sends_only_query_and_limit_and_reports_retry_after() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/v1/search/public", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut reader = BufReader::new(&mut socket);
            let mut headers = String::new();
            loop {
                let mut line = String::new();
                assert!(reader.read_line(&mut line).unwrap() > 0);
                if line == "\r\n" {
                    break;
                }
                headers.push_str(&line.to_ascii_lowercase());
            }
            assert!(headers.starts_with("post /v1/search/public http/1.1"));
            assert!(headers.contains("x-keenable-title: straggler"));
            assert!(!headers.contains("x-api-key:"));
            assert!(!headers.contains("authorization:"));
            let length = headers
                .lines()
                .find_map(|line| line.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            let mut payload = vec![0; length];
            reader.read_exact(&mut payload).unwrap();
            assert_eq!(
                serde_json::from_slice::<Value>(&payload).unwrap(),
                json!({
                    "query": "public example",
                    "max_results": 3,
                })
            );
            write!(socket, "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 120\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
        });
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let result = search_at(
            &client,
            &endpoint,
            &SearchRequest {
                query: " public example ".into(),
                max_results: 3,
                ..Default::default()
            },
        )
        .await;
        server.join().unwrap();
        assert_eq!(
            result.unwrap_err(),
            SearchError::RateLimited {
                retry_after_s: Some(120)
            }
        );
    }

    #[test]
    fn normalizes_public_hits_and_distinguishes_empty_from_malformed() {
        let hits = results(&json!({"results": [
            {"url": "http://127.0.0.1/admin", "title": "Local"},
            {"url": "https://private.example.org@public.example.org/", "title": "Credentials"},
            {"url": "https://example.org/article#section", "title": "Example", "snippet": "Snippet"},
            {"url": "https://example.org/article", "title": "Duplicate"},
            {"url": "https://example.net/page", "description": "Description"},
        ]}), 2).unwrap();
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].url.as_str(), "https://example.org/article");
        assert_eq!(hits[0].snippet, "Snippet");
        assert_eq!(hits[1].snippet, "Description");
        assert!(results(&json!({"results": []}), 5).unwrap().is_empty());
        assert_eq!(
            results(&json!({"results": [{"url":"file:///tmp/test"}]}), 5).unwrap_err(),
            SearchError::InvalidResponse
        );
        assert_eq!(
            results(&json!({"error":"denied"}), 5).unwrap_err(),
            SearchError::InvalidResponse
        );
    }
}
