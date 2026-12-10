use super::{
    engine_http::{add_hit, join_excerpts, public_result_url, EngineHttp},
    mcp_http,
};
use crate::web_search::types::*;
use serde_json::{json, Value};
use std::collections::HashSet;
use url::Url;

const ENDPOINT: &str = "https://mcp.parallel.ai/mcp?tools=web_search";

pub(super) async fn search(
    client: &EngineHttp,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    search_at(client, ENDPOINT, request).await
}

async fn search_at(
    client: &EngineHttp,
    endpoint: &str,
    request: &SearchRequest,
) -> Result<Vec<SearchHit>, SearchError> {
    let query = request.query.trim();
    let result = mcp_http::call(
        client,
        endpoint,
        "web_search",
        json!({
            "objective": format!("Find relevant web sources for this query: {query}"),
            "search_queries": [query]
        }),
    )
    .await?;
    results(result, request.max_results as usize)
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
        let snippet = join_excerpts(&item["excerpts"]);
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
    use super::super::engine_http::read_fixture_request;
    use super::*;
    use reqwest::Client;
    use std::{io::Write, net::TcpListener, time::Duration};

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
                let (headers_in, value) = read_fixture_request(&mut socket);
                assert!(headers_in.starts_with("post /mcp http/1.1"));
                assert!(!headers_in.contains("authorization:"));
                if method != "initialize" {
                    assert!(headers_in.contains("mcp-session-id: fixture-session"));
                    assert!(headers_in.contains("mcp-protocol-version: 2025-06-18"));
                }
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
        let client = EngineHttp::new(client, 4);
        let request = SearchRequest {
            query: " public search terms ".into(),
            ..Default::default()
        };
        let hits = search_at(&client, &endpoint, &request).await.unwrap();
        server.join().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].url.as_str(), "https://example.org/article");
        assert_eq!(hits[0].snippet, "First. Second.");
        assert_eq!(hits[0].published_at.as_deref(), Some("2026-03-05"));
        assert!(client.check_capacity(1).await.is_ok());
        assert!(client.check_capacity(2).await.is_err());
        assert!(matches!(
            search_at(&client, &endpoint, &request).await,
            Err(SearchError::RateLimited {
                retry_after_s: Some(1..=60)
            })
        ));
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
        assert!(
            mcp_http::matching_result(json!({"jsonrpc":"2.0","id":1,"result":{}}), 2).is_none()
        );
    }
}
