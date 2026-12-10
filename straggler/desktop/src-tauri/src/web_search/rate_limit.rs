use reqwest::header::{HeaderMap, RETRY_AFTER};
use std::time::{Duration, SystemTime};

pub(super) const DEFAULT_COOLDOWN: Duration = Duration::from_secs(60);

pub(super) fn retry_after(headers: &HeaderMap) -> Option<u32> {
    let value = headers.get(RETRY_AFTER)?.to_str().ok()?.trim();
    value.parse().ok().or_else(|| {
        let retry_at = httpdate::parse_http_date(value).ok()?;
        Some(whole_seconds(
            retry_at
                .duration_since(SystemTime::now())
                .unwrap_or_default(),
        ))
    })
}

pub(super) fn whole_seconds(delay: Duration) -> u32 {
    let rounded = delay
        .as_secs()
        .saturating_add(u64::from(delay.subsec_nanos() != 0));
    u32::try_from(rounded).unwrap_or(u32::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retry_after_accepts_seconds_and_dates_and_ignores_invalid_values() {
        let mut headers = HeaderMap::new();
        assert_eq!(retry_after(&headers), None);
        for (value, expected) in [
            ("120", Some(120)),
            ("Sun, 06 Nov 1994 08:49:37 GMT", Some(0)),
            ("-120", None),
            ("tomorrow", None),
            ("4294967296", None),
        ] {
            headers.insert(RETRY_AFTER, value.parse().unwrap());
            assert_eq!(retry_after(&headers), expected);
        }
        let future = SystemTime::now() + Duration::from_secs(300);
        headers.insert(
            RETRY_AFTER,
            httpdate::fmt_http_date(future).parse().unwrap(),
        );
        assert!(matches!(retry_after(&headers), Some(290..=300)));
        assert_eq!(whole_seconds(Duration::from_millis(1001)), 2);
    }
}
