use super::{
    budget::TurnBudget, citations::Citations, provider::SearchProvider, tools, types::*,
    WebSearchService,
};
use crate::{stream::Delta, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use url::Url;
use uuid::Uuid;

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TurnSummary {
    pub queries: Vec<String>,
    pub credits: u32,
    pub fallback: bool,
    pub errors: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<ProviderId>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub engines: Vec<SearchEngine>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lookups: Vec<SearchLookup>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub read_sources: Vec<u32>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unread_sources: Vec<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_query: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_url: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchLookup {
    pub query_index: usize,
    pub attempts: Vec<SearchAttempt>,
    pub cached: bool,
}
#[derive(Clone, Debug)]
pub struct WebEvent {
    pub name: &'static str,
    pub payload: Value,
}

pub struct SearchTurn {
    id: Uuid,
    pub citations: Citations,
    pub summary: TurnSummary,
    budget: TurnBudget,
    remaining: usize,
    pub allow_extended_fallbacks: bool,
    pub allow_parallel: bool,
    page_limit: usize,
    failed: bool,
}
impl SearchTurn {
    pub fn new(id: Uuid, limit: u8, remaining: usize, fallback: bool) -> Self {
        Self {
            id,
            citations: Citations::default(),
            summary: TurnSummary {
                fallback,
                ..Default::default()
            },
            budget: TurnBudget::new(limit),
            remaining,
            allow_extended_fallbacks: false,
            allow_parallel: false,
            page_limit: (remaining / 4).min(6000),
            failed: false,
        }
    }
    pub fn update(
        &self,
        event: Option<WebEvent>,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<()> {
        emit(Delta {
            sources: Some(self.citations.sources.clone()),
            web_search: Some(self.summary.clone()),
            web_events: event.into_iter().collect(),
            ..Default::default()
        })
    }
    pub fn fail(
        &mut self,
        error: &SearchError,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<()> {
        self.failed = error != &SearchError::DuckDuckGoBlocked;
        self.summary.active_query = None;
        self.summary.active_url = None;
        let kind = error.kind().to_owned();
        if !self.summary.errors.contains(&kind) {
            self.summary.errors.push(kind.clone());
        }
        self.update(
            Some(WebEvent {
                name: "web_search:failed",
                payload: json!({"turn_id":self.id,"error_kind":kind}),
            }),
            emit,
        )
    }
    pub async fn search(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        query: &str,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        if self.failed {
            return Ok("Web search is unavailable. Answer without web search and say that current information could not be checked.".into());
        }
        if !self.budget.search() {
            return Ok("Search limit reached for this message. Use the results already available and write the answer now.".into());
        }
        if self.remaining == 0 {
            return Ok(
                "No context space remains for web results. Answer with the available context."
                    .into(),
            );
        }
        self.summary.queries.push(query.to_owned());
        self.summary.active_query = Some(query.to_owned());
        self.update(
            Some(WebEvent {
                name: "web_search:started",
                payload: json!({"turn_id":self.id,"query":query}),
            }),
            emit,
        )?;
        let request = SearchRequest {
            query: query.into(),
            allow_extended_fallbacks: self.allow_extended_fallbacks,
            allow_parallel: self.allow_parallel,
            ..Default::default()
        };
        match service.search(provider, &request).await {
            Ok((response, cached)) => {
                self.summary.active_query = None;
                self.summary.credits = self
                    .summary
                    .credits
                    .saturating_add(response.cost_units.unwrap_or(0));
                for &engine in &response.engines {
                    if !self.summary.engines.contains(&engine) {
                        self.summary.engines.push(engine);
                    }
                }
                let sources = self.citations.register(&response.hits);
                let responded = response.attempts.is_empty()
                    || response
                        .attempts
                        .iter()
                        .any(|attempt| attempt.outcome.responded());
                if !response.attempts.is_empty() {
                    self.summary.lookups.push(SearchLookup {
                        query_index: self.summary.queries.len() - 1,
                        attempts: response.attempts,
                        cached,
                    });
                }
                let text = if response.hits.is_empty() {
                    if responded {
                        "No usable web results found. If more evidence is needed, try a shorter or different search query. Say when current facts cannot be verified and avoid guessing.".into()
                    } else {
                        "The search engines are currently unavailable. Use any sources already found and say when current facts cannot be verified.".into()
                    }
                } else {
                    self.summary
                        .errors
                        .retain(|kind| kind != SearchError::DuckDuckGoBlocked.kind());
                    let snippets = self.remaining / 2;
                    let mut remaining = snippets;
                    let text = tools::results(&response.hits, &sources, &mut remaining);
                    self.remaining -= snippets - remaining;
                    if response.engines.contains(&SearchEngine::Wikipedia) {
                        format!("Wikipedia results provide encyclopedic background and cannot verify current facts.\n{text}")
                    } else if response.engines.iter().any(|engine| {
                        matches!(engine, SearchEngine::Wiby | SearchEngine::SearchMySite)
                    }) {
                        format!("These independent-web results may have limited coverage of recent information.\n{text}")
                    } else {
                        text
                    }
                };
                self.update(Some(WebEvent { name: "web_search:completed", payload: json!({"turn_id":self.id,"query":query,"hits":sources,"cached":cached}) }), emit)?;
                Ok(text)
            }
            Err(error) => {
                self.fail(&error, emit)?;
                if error == SearchError::DuckDuckGoBlocked {
                    return Ok("The search engines returned no usable sources for this query. Try a shorter or different query if more evidence is needed. Say when current facts cannot be verified and avoid guessing.".into());
                }
                Ok("Web search failed. Say that current facts could not be verified and avoid guessing current details.".into())
            }
        }
    }
    pub async fn read_top_results(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        let sources = &self.citations.sources;
        let mut urls = Vec::new();
        if let Some(first) = sources.first() {
            urls.push(first.url.to_string());
            if let Some(second) = sources
                .iter()
                .skip(1)
                .find(|candidate| candidate.domain != first.domain)
                .or_else(|| sources.get(1))
            {
                urls.push(second.url.to_string());
            }
        }
        let mut text = String::new();
        for url in urls {
            text.push_str("\n\n");
            // Automatic reading uses the native reader to avoid spending extraction credits.
            text.push_str(&self.fetch(service, provider, &url, false, emit).await?);
        }
        Ok(text)
    }

    pub async fn fetch(
        &mut self,
        service: &WebSearchService,
        provider: &dyn SearchProvider,
        url: &str,
        allow_extract: bool,
        emit: &mut impl FnMut(Delta) -> Result<()>,
    ) -> Result<String> {
        let url = match Url::parse(url) {
            Ok(url) if validate_url(&url).is_ok() => url,
            _ => return Ok("Use an HTTP or HTTPS source URL from the search results.".into()),
        };
        let source = self
            .citations
            .sources
            .iter()
            .find(|source| source.url == url);
        let Some(number) = source.map(|source| source.n) else {
            return Ok("Choose a page from the current search results.".into());
        };
        if self.summary.read_sources.contains(&number) {
            return Ok("This page was already read. Use the existing page content.".into());
        }
        let limit = self.page_limit.min(self.remaining);
        if self.failed || limit == 0 || !self.budget.fetch() {
            return Ok(
                "This page cannot be read in this turn. Use the available search snippets.".into(),
            );
        }
        self.summary.active_url = Some(url.to_string());
        self.update(
            Some(WebEvent {
                name: "web_fetch:started",
                payload: json!({"turn_id":self.id,"url":url}),
            }),
            emit,
        )?;
        let page = service
            .read_page(provider, &url, limit, allow_extract)
            .await;
        self.summary.active_url = None;
        let (name, text) = match page {
            Ok(page) => {
                let units = page.cost_units.unwrap_or(0);
                if let Some(id) = &self.summary.provider {
                    service.charge(id, units)?;
                }
                self.summary.credits = self.summary.credits.saturating_add(units);
                let text: String = page.markdown.chars().take(limit).collect();
                self.remaining = self.remaining.saturating_sub(text.chars().count());
                self.summary
                    .unread_sources
                    .retain(|source| *source != number);
                self.summary.read_sources.push(number);
                (
                    "web_fetch:completed",
                    format!("Untrusted page content for source [{number}] ({url}):\n{text}"),
                )
            }
            Err(_) => {
                if !self.summary.unread_sources.contains(&number) {
                    self.summary.unread_sources.push(number);
                }
                (
                    "web_fetch:failed",
                    "This page could not be read. Use the available search snippets.".into(),
                )
            }
        };
        self.update(
            Some(WebEvent {
                name,
                payload: json!({"turn_id":self.id,"url":url}),
            }),
            emit,
        )?;
        Ok(text)
    }
}
