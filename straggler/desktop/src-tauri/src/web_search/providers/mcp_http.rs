use super::engine_http::{check_status, network_error, MAX_RESPONSE_BYTES};
use crate::{stream::Decoder, web_search::types::SearchError};
use futures_util::StreamExt;
use reqwest::{header, Client, Response};
use serde_json::{json, Value};

const PROTOCOL_VERSION: &str = "2025-06-18";

// Endpoints and tool names are fixed by their adapters. This client never runs
// tools advertised by the remote server.
pub(super) async fn call(
    client: &Client,
    endpoint: &str,
    tool: &str,
    arguments: Value,
) -> Result<Value, SearchError> {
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
        _ => return Err(SearchError::InvalidResponse),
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

    let response = post_initialized()
        .json(&json!({
            "jsonrpc": "2.0", "id": 2, "method": "tools/call",
            "params": {"name": tool, "arguments": arguments}
        }))
        .send()
        .await
        .map_err(network_error)?;
    rpc_result(response, 2).await
}

async fn rpc_result(response: Response, id: u64) -> Result<Value, SearchError> {
    check_status(&response)?;
    let kind = response
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next());
    if !matches!(kind, Some("application/json" | "text/event-stream")) {
        return Err(SearchError::InvalidResponse);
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
            return Err(SearchError::InvalidResponse);
        }
        if event_stream {
            let events = decoder
                .push(&bytes)
                .map_err(|_| SearchError::InvalidResponse)?;
            for event in events {
                let message =
                    serde_json::from_str(&event).map_err(|_| SearchError::InvalidResponse)?;
                if let Some(result) = matching_result(message, id) {
                    return result;
                }
            }
        } else {
            body.extend_from_slice(&bytes);
        }
    }
    let message = serde_json::from_slice(&body).map_err(|_| SearchError::InvalidResponse)?;
    matching_result(message, id).ok_or(SearchError::InvalidResponse)?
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
