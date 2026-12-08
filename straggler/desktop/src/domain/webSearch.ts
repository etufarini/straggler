export const DIRECT_SEARCH_NOTICE_VERSION = 2;

export interface WebSource {
  n: number;
  title: string;
  url: string;
  domain: string;
  published_at?: string | null;
}
export const searchEngineNames = {
  duck_duck_go: 'DuckDuckGo',
  parallel: 'Parallel',
  wiby: 'Wiby',
  search_my_site: 'Search My Site',
  wikipedia: 'Wikipedia',
};
type SearchEngine = keyof typeof searchEngineNames;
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
    unavailable: 'Unavailable',
  }[outcome.status];
}

export interface WebSearchTurn {
  queries: string[];
  credits: number;
  fallback: boolean;
  errors: string[];
  provider?: string;
  engines?: SearchEngine[];
  lookups?: {
    queryIndex: number;
    attempts: { engine: SearchEngine; outcome: SearchOutcome }[];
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
  selected: string;
  saved: boolean;
  available: boolean;
  error: string | null;
  errorKind: string | null;
  quota: WebQuota | null;
}
export function webSearchDisclosure(
  provider: { id: string; name: string },
  parallel = false,
): string {
  return provider.id === 'direct'
    ? `Queries go to DuckDuckGo first. If it cannot supply sources, Straggler can query ${parallel ? 'Parallel, then ' : ''}Wiby and Search My Site, then Wikipedia for background. Straggler opens public pages directly.`
    : `Search queries go to ${provider.name}. If Straggler cannot read a page directly, it may send the URL to the service for extraction.`;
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
