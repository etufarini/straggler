use super::direct::{add_hit, check_status, network_error, public_result_url, MAX_RESPONSE_BYTES};
use crate::{stream::Decoder, web_search::types::*};
use futures_util::StreamExt;
use reqwest::{header, Client, Response};
use serde_json::{json, Value};
use std::collections::HashSet;
use url::Url;

const ENDPOINT: &str = "https://mcp.parallel.ai/mcp?tools=web_search";
const PROTOCOL_VERSION: &str = "2025-06-18";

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
    let post = || {
        client
            .post(endpoint)
            .header(header::ACCEPT, "application/json, text/event-stream")
    };
    let response = post()
        .json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "Straggler", "version": env!("CARGO_PKG_VERSION")}
            }
        }))
        .send()
        .await
        .map_err(network_error)?;
    let session = response.headers().get("Mcp-Session-Id").cloned();
    let initialized = rpc_result(response, 1).await?;
    let version = match initialized["protocolVersion"].as_str() {
        Some(version @ ("2025-03-26" | PROTOCOL_VERSION | "2025-11-25")) => version,
        _ => return Err(SearchError::ProviderUnavailable),
    };
    let post_initialized = || {
        let post = post().header("MCP-Protocol-Version", version);
        match &session {
            Some(session) => post.header("Mcp-Session-Id", session.clone()),
            None => post,
        }
    };
    let notification = post_initialized()
        .json(&json!({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        .send()
        .await
        .map_err(network_error)?;
    check_status(&notification)?;

    // Send only the query to the approved service, without chat history or page contents.
    let query = request.query.trim();
    let response = post_initialized()
        .json(&json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {
                "name": "web_search",
                "arguments": {
                    "objective": format!("Find relevant web sources for this query: {query}"),
                    "search_queries": [query]
                }
            }
        }))
        .send()
        .await
        .map_err(network_error)?;
    results(rpc_result(response, 2).await?, request.max_results as usize)
}

async fn rpc_result(response: Response, id: u64) -> Result<Value, SearchError> {
    check_status(&response)?;
    let kind = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next());
    if !matches!(kind, Some("application/json" | "text/event-stream")) {
        return Err(SearchError::ProviderUnavailable);
    }
    let event_stream = kind == Some("text/event-stream");
    let mut decoder = Decoder::default();
    let mut body = Vec::new();
    let mut total = 0;
    let mut stream = response.bytes_stream();
    while let Some(bytes) = stream.next().await {
        let bytes = bytes.map_err(network_error)?;
        total += bytes.len();
        if total > MAX_RESPONSE_BYTES {
            return Err(SearchError::ProviderUnavailable);
        }
        if event_stream {
            let events = decoder
                .push(&bytes)
                .map_err(|_| SearchError::ProviderUnavailable)?;
            for event in events {
                let message =
                    serde_json::from_str(&event).map_err(|_| SearchError::ProviderUnavailable)?;
                if let Some(result) = matching_result(message, id) {
                    return result;
                }
            }
        } else {
            body.extend_from_slice(&bytes);
        }
    }
    let message = serde_json::from_slice(&body).map_err(|_| SearchError::ProviderUnavailable)?;
    matching_result(message, id).ok_or(SearchError::ProviderUnavailable)?
}

fn matching_result(mut message: Value, id: u64) -> Option<Result<Value, SearchError>> {
    if message["jsonrpc"].as_str() != Some("2.0") || message["id"].as_u64() != Some(id) {
        return None;
    }
    let result = message.get_mut("result").map_or(Value::Null, Value::take);
    Some(if result.is_null() || message.get("error").is_some() {
        Err(SearchError::ProviderUnavailable)
    } else {
        Ok(result)
    })
}

fn results(mut result: Value, limit: usize) -> Result<Vec<SearchHit>, SearchError> {
    if result["isError"] == true {
        return Err(SearchError::ProviderUnavailable);
    }
    let mut data = result
        .get_mut("structuredContent")
        .map_or(Value::Null, Value::take);
    if data["results"].is_null() {
        let content = result["content"]
            .as_array()
            .ok_or(SearchError::ProviderUnavailable)?;
        data = content
            .iter()
            .filter(|block| block["type"] == "text")
            .filter_map(|block| serde_json::from_str::<Value>(block["text"].as_str()?).ok())
            .find(|value| value["results"].is_array())
            .ok_or(SearchError::ProviderUnavailable)?;
    }
    let items = data["results"]
        .as_array()
        .ok_or(SearchError::ProviderUnavailable)?;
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
        let snippet: String = item["excerpts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .flat_map(|excerpt| excerpt.chars().chain(std::iter::once(' ')))
            .take(600)
            .collect();
        let index = hits.len();
        add_hit(&mut hits, &mut seen, Some(url.clone()), title, &snippet);
        if let Some(hit) = hits.get_mut(index) {
            hit.published_at = item["publish_date"]
                .as_str()
                .filter(|date| {
                    date.len() == 10
                        && date.bytes().enumerate().all(|(index, byte)| {
                            if matches!(index, 4 | 7) {
                                byte == b'-'
                            } else {
                                byte.is_ascii_digit()
                            }
                        })
                })
                .map(str::to_owned);
        }
        if hits.len() == limit {
            break;
        }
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
    async fn anonymous_search_sends_only_the_query_and_handles_sse() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/mcp", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let result = json!({"results": [
                {"url": "http://127.0.0.1/private", "title": "Private"},
                {"url": "https://user:pass@example.com/", "title": "Credentials"},
                {"url": "https://example.org/article#section", "title": "Public article", "excerpts": ["First.", "Second."], "publish_date": "2026-03-05"},
                {"url": "https://example.org/article", "title": "Duplicate"},
                {"url": "/relative", "title": "Relative"}
            ]});
            let envelope = json!({"jsonrpc": "2.0", "id": 2, "result": {
                "content": [{"type": "text", "text": result.to_string()}]
            }});
            let event = format!(
                "event: message\r\ndata: {{\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\"}}\r\n\r\nevent: message\r\ndata: {envelope}\r\n\r\n"
            );
            for (method, status, headers, body) in [
                (
                    "initialize",
                    "200 OK",
                    "Content-Type: application/json\r\nMcp-Session-Id: fixture-session\r\n",
                    r#"{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18"}}"#,
                ),
                ("notifications/initialized", "202 Accepted", "", ""),
                (
                    "tools/call",
                    "200 OK",
                    "Content-Type: text/event-stream\r\n",
                    event.as_str(),
                ),
            ] {
                let (mut socket, _) = listener.accept().unwrap();
                socket
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut reader = BufReader::new(&mut socket);
                let mut headers_in = String::new();
                loop {
                    let mut line = String::new();
                    assert!(reader.read_line(&mut line).unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    headers_in.push_str(&line.to_ascii_lowercase());
                }
                assert!(headers_in.starts_with("post /mcp http/1.1"));
                assert!(!headers_in.contains("authorization:"));
                if method != "initialize" {
                    assert!(headers_in.contains("mcp-session-id: fixture-session"));
                    assert!(headers_in.contains("mcp-protocol-version: 2025-06-18"));
                }
                let content_length = headers_in
                    .lines()
                    .find_map(|line| {
                        line.strip_prefix("content-length: ")
                            .and_then(|length| length.parse().ok())
                    })
                    .unwrap();
                let mut payload = vec![0; content_length];
                reader.read_exact(&mut payload).unwrap();
                let value: Value = serde_json::from_slice(&payload).unwrap();
                assert_eq!(value["method"], method);
                if method == "tools/call" {
                    assert_eq!(
                        value["params"],
                        json!({ "name": "web_search", "arguments": {
                            "objective": "Find relevant web sources for this query: public search terms",
                            "search_queries": ["public search terms"]
                        }})
                    );
                }
                write!(socket, "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        let hits = search_at(
            &client,
            &endpoint,
            &SearchRequest {
                query: " public search terms ".into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        server.join().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].url.as_str(), "https://example.org/article");
        assert_eq!(hits[0].snippet, "First. Second.");
        assert_eq!(hits[0].published_at.as_deref(), Some("2026-03-05"));
    }

    #[test]
    fn malformed_tool_output_is_unavailable_and_empty_results_are_valid() {
        for value in [
            json!("unexpected"),
            json!({"isError": true}),
            json!({"content": []}),
        ] {
            assert_eq!(
                results(value, 5).unwrap_err(),
                SearchError::ProviderUnavailable
            );
        }
        assert!(results(json!({"structuredContent": {"results": []}}), 5)
            .unwrap()
            .is_empty());
        assert!(matching_result(json!({"jsonrpc":"2.0","id":1,"result":{}}), 2).is_none());
    }
}
