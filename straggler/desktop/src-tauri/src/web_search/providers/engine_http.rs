use crate::web_search::{fetch_local, rate_limit, types::*};
use futures_util::StreamExt;
use reqwest::{header, Client, RequestBuilder, Response, StatusCode};
use serde_json::Value;
use std::{
    collections::{HashSet, VecDeque},
    time::Duration,
};
use tokio::{sync::Mutex, time::Instant};
use url::Url;

pub(super) const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
const REQUEST_SPACING: Duration = Duration::from_secs(1);
const REQUEST_WINDOW: Duration = Duration::from_secs(60);

pub(super) struct EngineHttp {
    client: Client,
    max_requests: usize,
    starts: Mutex<VecDeque<Instant>>,
}

impl EngineHttp {
    pub(super) fn new(client: Client, max_requests: usize) -> Self {
        Self {
            client,
            max_requests,
            starts: Mutex::default(),
        }
    }

    pub(super) fn post(&self, endpoint: &str) -> RequestBuilder {
        self.client.post(endpoint)
    }

    pub(super) async fn check_capacity(&self, requests: usize) -> Result<(), SearchError> {
        let mut starts = self.starts.lock().await;
        self.allow(&mut starts, requests)
    }

    fn allow(&self, starts: &mut VecDeque<Instant>, requests: usize) -> Result<(), SearchError> {
        let now = Instant::now();
        starts.retain(|start| now.duration_since(*start) < REQUEST_WINDOW);
        let needed = starts.len() + requests;
        if needed > self.max_requests {
            let retry_after_s = starts
                .get(needed - self.max_requests - 1)
                .map(|start| rate_limit::whole_seconds(*start + REQUEST_WINDOW - now));
            return Err(SearchError::RateLimited { retry_after_s });
        }
        Ok(())
    }

    pub(super) async fn send(&self, request: RequestBuilder) -> Result<Response, SearchError> {
        {
            // Count each POST, including MCP setup. Waiting for spacing is cancellable
            // and stays within the caller's engine deadline.
            let mut starts = self.starts.lock().await;
            self.allow(&mut starts, 1)?;
            if let Some(last) = starts.back() {
                tokio::time::sleep_until(*last + REQUEST_SPACING).await;
            }
            starts.push_back(Instant::now());
        }
        request.send().await.map_err(network_error)
    }
}

pub(super) fn media_type(response: &Response) -> Option<&str> {
    response
        .headers()
        .get(header::CONTENT_TYPE)?
        .to_str()
        .ok()?
        .split(';')
        .next()
}

pub(super) async fn read_body(
    response: Response,
    content_type: &str,
) -> Result<Vec<u8>, SearchError> {
    if media_type(&response) != Some(content_type)
        || response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err(SearchError::InvalidResponse);
    }
    let mut bytes = Vec::new();
    let mut stream = response.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(network_error)?;
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err(SearchError::InvalidResponse);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

pub(super) fn join_excerpts(excerpts: &Value) -> String {
    excerpts
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .flat_map(|text| text.chars().chain(std::iter::once(' ')))
        .take(600)
        .collect()
}

pub(super) fn public_result_url(item: &Value) -> Option<Url> {
    let mut url = Url::parse(item["url"].as_str()?).ok()?;
    validate_url(&url).ok()?;
    match url.host()? {
        url::Host::Ipv4(address) if !fetch_local::public_address(address.into()) => return None,
        url::Host::Ipv6(address) if !fetch_local::public_address(address.into()) => return None,
        url::Host::Domain(domain)
            if !domain.trim_end_matches('.').contains('.')
                || domain.trim_end_matches('.').ends_with(".localhost")
                || domain.trim_end_matches('.').ends_with(".local") =>
        {
            return None
        }
        _ => {}
    }
    url.set_fragment(None);
    Some(url)
}

pub(super) fn add_hit(
    hits: &mut Vec<SearchHit>,
    seen: &mut HashSet<Url>,
    item: &Value,
    url: Url,
    snippet: &str,
) {
    let title: String = item["title"]
        .as_str()
        .map(str::trim)
        .filter(|title| !title.is_empty())
        .unwrap_or_else(|| url.host_str().unwrap_or_default())
        .chars()
        .take(4096)
        .collect();
    if title.is_empty() || !seen.insert(url.clone()) {
        return;
    }
    if let Ok(hit) = SearchHit::new(title, url, snippet.trim()) {
        hits.push(hit);
    }
}

pub(super) fn network_error(error: reqwest::Error) -> SearchError {
    if error.is_timeout() {
        SearchError::Timeout
    } else {
        SearchError::Offline
    }
}

pub(super) fn check_status(response: &reqwest::Response) -> Result<(), SearchError> {
    if response.status().is_success() {
        return Ok(());
    }
    if response.status() == StatusCode::FORBIDDEN {
        return Err(SearchError::EngineBlocked);
    }
    if response.status() != StatusCode::TOO_MANY_REQUESTS {
        return Err(SearchError::ProviderUnavailable);
    }
    Err(SearchError::RateLimited {
        retry_after_s: rate_limit::retry_after(response.headers()),
    })
}

#[cfg(test)]
pub(super) fn read_fixture_request(socket: &mut std::net::TcpStream) -> (String, Value) {
    use std::{
        io::{BufRead, BufReader, Read},
        time::Duration,
    };

    socket
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    let mut reader = BufReader::new(socket);
    let mut headers = String::new();
    loop {
        let mut line = String::new();
        assert!(reader.read_line(&mut line).unwrap() > 0);
        if line == "\r\n" {
            break;
        }
        headers.push_str(&line.to_ascii_lowercase());
    }
    let length = headers
        .lines()
        .find_map(|line| line.strip_prefix("content-length: "))
        .expect("fixture expects a JSON request with a content length")
        .parse()
        .unwrap();
    let mut body = vec![0; length];
    reader.read_exact(&mut body).unwrap();
    (headers, serde_json::from_slice(&body).unwrap())
}
