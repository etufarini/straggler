use super::engine_http::{
    check_status, media_type, network_error, read_body, EngineHttp, MAX_RESPONSE_BYTES,
};
use crate::{stream::Decoder, web_search::types::SearchError};
use futures_util::StreamExt;
use reqwest::{header, Response};
use serde_json::{json, Value};

const PROTOCOL_VERSION: &str = "2025-06-18";

// Endpoints and tool names are fixed by their adapters. This client never runs
// tools advertised by the remote server.
pub(super) async fn call(
    client: &EngineHttp,
    endpoint: &str,
    tool: &str,
    arguments: Value,
) -> Result<Value, SearchError> {
    // Avoid starting a handshake when the local window cannot fit the tool call.
    client.check_capacity(3).await?;
    let post = || {
        client
            .post(endpoint)
            .header(header::ACCEPT, "application/json, text/event-stream")
    };
    let response = client
        .send(post().json(&json!({
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {"name": "Straggler", "version": env!("CARGO_PKG_VERSION")}
            }
        })))
        .await?;
    let session = response.headers().get("Mcp-Session-Id").cloned();
    let initialized = rpc_result(response, 1).await?;
    let version = match initialized["protocolVersion"].as_str() {
        Some(version @ ("2025-03-26" | PROTOCOL_VERSION | "2025-11-25")) => version,
        _ => return Err(SearchError::InvalidResponse),
    };
    let post_initialized = || {
        let post = post().header("MCP-Protocol-Version", version);
        match &session {
            Some(session) => post.header("Mcp-Session-Id", session.clone()),
            None => post,
        }
    };
    let notification = client
        .send(post_initialized().json(&json!({
            "jsonrpc": "2.0", "method": "notifications/initialized"
        })))
        .await?;
    check_status(&notification)?;

    let response = client
        .send(post_initialized().json(&json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": tool, "arguments": arguments}
        })))
        .await?;
    rpc_result(response, 2).await
}

async fn rpc_result(response: Response, id: u64) -> Result<Value, SearchError> {
    check_status(&response)?;
    if media_type(&response) != Some("text/event-stream") {
        let body = read_body(response, "application/json").await?;
        let message = serde_json::from_slice(&body).map_err(|_| SearchError::InvalidResponse)?;
        return matching_result(message, id).ok_or(SearchError::InvalidResponse)?;
    }
    let mut decoder = Decoder::default();
    let mut total = 0;
    let mut stream = response.bytes_stream();
    while let Some(bytes) = stream.next().await {
        let bytes = bytes.map_err(network_error)?;
        total += bytes.len();
        if total > MAX_RESPONSE_BYTES {
            return Err(SearchError::InvalidResponse);
        }
        for event in decoder
            .push(&bytes)
            .map_err(|_| SearchError::InvalidResponse)?
        {
            let message = serde_json::from_str(&event).map_err(|_| SearchError::InvalidResponse)?;
            if let Some(result) = matching_result(message, id) {
                return result;
            }
        }
    }
    Err(SearchError::InvalidResponse)
}

pub(super) fn matching_result(mut message: Value, id: u64) -> Option<Result<Value, SearchError>> {
    if message["jsonrpc"].as_str() != Some("2.0") || message["id"].as_u64() != Some(id) {
        return None;
    }
    let result = message.get_mut("result").map_or(Value::Null, Value::take);
    Some(if result.is_null() || message.get("error").is_some() {
        Err(SearchError::InvalidResponse)
    } else {
        Ok(result)
    })
}

#[cfg(test)]
mod tests {
    use super::super::engine_http::read_fixture_request;
    use super::*;
    use reqwest::Client;
    use std::{io::Write, net::TcpListener, time::Duration};

    #[tokio::test]
    async fn rejects_wrong_media_type_and_oversized_json() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let endpoint = format!("http://{}/mcp", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            read_fixture_request(&mut socket);
            let body = r#"{"jsonrpc":"2.0","id":1,"result":{}}"#;
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            drop(socket);
            let (mut socket, _) = listener.accept().unwrap();
            read_fixture_request(&mut socket);
            write!(socket, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", MAX_RESPONSE_BYTES + 1).unwrap();
        });
        let client = Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(3))
            .build()
            .unwrap();
        for _ in 0..2 {
            let response = client
                .post(&endpoint)
                .json(&json!({}))
                .send()
                .await
                .unwrap();
            assert_eq!(
                rpc_result(response, 1).await,
                Err(SearchError::InvalidResponse)
            );
        }
        server.join().unwrap();
    }
}
