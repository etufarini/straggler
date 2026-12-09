use crate::web_search::{fetch_local, types::*};
use futures_util::StreamExt;
use reqwest::{header, Response, StatusCode};
use serde_json::Value;
use std::{collections::HashSet, time::SystemTime};
use url::Url;

pub(super) const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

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

pub(super) fn public_result_url(mut url: Url) -> Option<Url> {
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
    url: Option<Url>,
    title: &str,
    snippet: &str,
) {
    let title: String = title.trim().chars().take(4096).collect();
    if title.is_empty() {
        return;
    }
    let Some(url) = url.filter(|url| seen.insert(url.clone())) else {
        return;
    };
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
    let retry_after_s = response
        .headers()
        .get(header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value.parse().ok().or_else(|| {
                let retry = httpdate::parse_http_date(value).ok()?;
                let delay = retry.duration_since(SystemTime::now()).unwrap_or_default();
                Some(delay.as_secs().saturating_add(1).min(u32::MAX as u64) as u32)
            })
        });
    Err(SearchError::RateLimited { retry_after_s })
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
