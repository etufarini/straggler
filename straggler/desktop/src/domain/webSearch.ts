import type { UiPreferences } from './types';

export const DIRECT_SEARCH_NOTICE_VERSION = 2;

export interface WebSource {
  n: number;
  title: string;
  url: string;
  domain: string;
  published_at?: string | null;
}
export interface SearchEngineInfo {
  id: string;
  name: string;
  configurable: boolean;
}

export function searchEngineName(id: string, engines: readonly SearchEngineInfo[] = []): string {
  return engines.find((engine) => engine.id === id)?.name ?? id;
}

export function enabledDirectEngines(preferences: UiPreferences): string[] {
  return (
    preferences.directSearchEngines ??
    (preferences.directSearchParallel ? ['duck_duck_go', 'parallel'] : ['duck_duck_go'])
  );
}
type SearchOutcome =
  | { status: 'results'; count: number }
  | {
      status:
        | 'noResults'
        | 'noUsableResults'
        | 'blocked'
        | 'coolingDown'
        | 'rateLimited'
        | 'offline'
        | 'timeout'
        | 'budgetExpired'
        | 'invalidResponse'
        | 'unavailable';
    };

export function searchOutcomeLabel(outcome: SearchOutcome): string {
  if (outcome.status === 'results')
    return `${outcome.count} ${outcome.count === 1 ? 'result' : 'results'}`;
  return {
    noResults: 'No results',
    noUsableResults: 'No usable results',
    blocked: 'Access blocked',
    coolingDown: 'Skipped during cooldown',
    rateLimited: 'Rate limited',
    offline: 'Could not connect',
    timeout: 'Timed out',
    budgetExpired: 'Search time limit reached',
    invalidResponse: 'Unexpected response',
    unavailable: 'Unavailable',
  }[outcome.status];
}

export interface WebSearchTurn {
  queries: string[];
  credits: number;
  fallback: boolean;
  errors: string[];
  provider?: string;
  engines?: string[];
  lookups?: {
    queryIndex: number;
    attempts: { engine: string; outcome: SearchOutcome }[];
    cached: boolean;
  }[];
  readSources?: number[];
  unreadSources?: number[];
  activeQuery?: string;
  activeUrl?: string;
}
export interface WebSearchRetry {
  id: string;
  name: string;
  parallelOnce?: boolean;
}
export interface WebQuota {
  used: number;
  limit: number | null;
  resets_on: string | null;
}
interface SearchProviderInfo {
  id: string;
  name: string;
  signupUrl: string | null;
  keyPlaceholder: string | null;
  planDescription: string;
  searchCostDescription: string;
}
export interface WebSearchStatus {
  providers: SearchProviderInfo[];
  directEngines: SearchEngineInfo[];
  selected: string;
  saved: boolean;
  available: boolean;
  error: string | null;
  errorKind: string | null;
  quota: WebQuota | null;
}
export function webSearchDisclosure(
  provider: { id: string; name: string },
  preferences: UiPreferences,
  engines: readonly SearchEngineInfo[] = [],
): string {
  if (provider.id !== 'direct')
    return `Search queries go to ${provider.name}. If Straggler cannot read a page directly, it may send the URL to the service for extraction.`;
  const [preferred, ...fallbacks] = enabledDirectEngines(preferences).map((id) =>
    searchEngineName(id, engines),
  );
  const general = preferred
    ? `Queries go to ${preferred} first. If needed, Straggler can query ${fallbacks.map((name) => `${name}, then `).join('')}`
    : 'Straggler searches ';
  return `${general}Wiby and Search My Site, then Wikipedia for background. Straggler opens public pages directly.`;
}
export function webSearchError(kind: string, provider = 'The search service'): string {
  switch (kind) {
    case 'offline':
      return 'You’re offline';
    case 'invalid_credentials':
      return `${provider} didn’t accept the API key`;
    case 'quota_exhausted':
      return `This month’s ${provider} credits are used up`;
    case 'not_configured':
      return 'Web search needs an API key';
    case 'rate_limited':
      return 'The search service has limited requests. Try again later.';
    case 'timeout':
      return 'The web search timed out';
    case 'provider_unavailable':
      return 'The search service is unavailable';
    case 'duck_duck_go_blocked':
      return 'DuckDuckGo blocked the search';
    case 'invalid_request':
      return 'The search service could not run this query';
    default:
      return kind;
  }
}
export function sourceUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}
