import type { Delta, UiPreferences } from '../domain/types';
import { enabledDirectEngines } from '../domain/webSearch';
import type { WebSearchStatus, WebSearchTurn, WebSource } from '../domain/webSearch';

// Deliberately synthetic: no keychain access, remote search, page request or inference.
export function createWebSearchFixture(scenario: string) {
  const direct = scenario.startsWith('web-direct');
  const directEngines = direct
    ? [
        { id: 'keenable', name: 'Keenable' },
        { id: 'parallel', name: 'Parallel' },
      ]
    : [];
  let saved = direct
    ? scenario === 'web-direct-error'
    : scenario.startsWith('web-') && scenario !== 'web-no-key';
  let used = scenario === 'web-low' ? 850 : scenario === 'web-exhausted' ? 1000 : 120;
  const limit = 1000;
  function preferences(): UiPreferences {
    return JSON.parse(
      localStorage.getItem('straggler-fixture-ui-preferences') ||
        '{"sidebarCollapsed":false,"presenceExpanded":null}',
    );
  }
  function status(): WebSearchStatus {
    const selected = direct ? preferences().webSearchProvider || 'direct' : 'mock';
    return {
      directEngines,
      providers: [
        ...(direct
          ? [
              {
                id: 'direct',
                name: 'Direct search',
                signupUrl: null,
                keyPlaceholder: null,
                planDescription: 'No API key required.',
                searchCostDescription: 'no API credits',
              },
            ]
          : []),
        {
          id: direct ? 'tavily' : 'mock',
          name: direct ? 'Tavily' : 'Mock search',
          signupUrl: 'https://example.org/key',
          keyPlaceholder: 'demo-…',
          planDescription: 'Demonstration service. No remote requests are made.',
          searchCostDescription: 'about 1 simulated credit each',
        },
      ],
      selected,
      saved,
      available:
        selected === 'direct'
          ? enabledDirectEngines(preferences(), directEngines).length > 0
          : saved,
      error: null,
      errorKind: null,
      quota: saved ? { used, limit, resets_on: '2026-12-01' } : null,
    };
  }
  function emit(name: string, payload: unknown) {
    window.dispatchEvent(new CustomEvent(`straggler-fixture-event:${name}`, { detail: payload }));
  }
  async function invoke(command: string, args: Record<string, unknown>) {
    if (command === 'web_search_status') {
      const refresh = args.refresh === true;
      emit('web_search:status-checked', refresh);
      return refresh && scenario === 'web-usage-limited'
        ? { ...status(), errorKind: 'rate_limited' }
        : status();
    }
    if (command === 'web_search_key_save') {
      if (args.key !== null && scenario === 'web-offline') throw new Error('offline');
      if (
        args.key !== null &&
        (scenario === 'web-invalid' || String(args.key).includes('rejected'))
      )
        throw new Error('invalid_credentials');
      saved = args.key !== null;
      return status();
    }
    if (command === 'open_web_url') {
      window.dispatchEvent(new CustomEvent('straggler-fixture-external-url', { detail: args.url }));
      return;
    }
    throw new Error(`Unexpected mock search command: ${command}`);
  }
  async function search(
    request: {
      requestId: string;
      webSearch?: boolean;
      webSearchQuery?: string;
      webSearchProvider?: string;
    },
    channel: { onmessage: (delta: Delta) => void },
  ): Promise<Partial<Delta>> {
    window.dispatchEvent(
      new CustomEvent('straggler-fixture-chat-web-enabled', { detail: request.webSearch === true }),
    );
    if (!request.webSearch) return {};
    const provider = request.webSearchProvider || status().selected;
    const query = request.webSearchQuery || 'Demonstration query';
    const usingDirect = provider === 'direct';
    const enabled = enabledDirectEngines(preferences(), directEngines);
    const error = usingDirect
      ? enabled.length === 0
        ? 'no_search_engines'
        : null
      : !saved
        ? 'not_configured'
        : scenario === 'web-offline'
          ? 'offline'
          : scenario === 'web-invalid'
            ? 'invalid_credentials'
            : scenario === 'web-exhausted'
              ? 'quota_exhausted'
              : null;
    const configured = error !== 'no_search_engines';
    const summary: WebSearchTurn = {
      queries: configured ? [query] : [],
      provider,
      credits: 0,
      fallback: scenario === 'web-no-tools',
      errors: [],
    };
    if (configured) {
      channel.onmessage({
        content: '',
        reasoning: '',
        webSearch: { ...structuredClone(summary), activeQuery: query },
        sources: [],
      });
      emit('web_search:started', { turn_id: request.requestId, query });
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const sources: WebSource[] = [];
    if (error) {
      summary.errors.push(error);
      emit('web_search:failed', { turn_id: request.requestId, error_kind: error });
    } else {
      if (usingDirect) {
        const attempts: NonNullable<WebSearchTurn['lookups']>[number]['attempts'] = [];
        for (const engine of enabled) {
          if (engine === 'keenable' && scenario !== 'web-direct') {
            attempts.push({
              engine,
              outcome: { status: scenario === 'web-direct-engines' ? 'rateLimited' : 'blocked' },
            });
            continue;
          }
          summary.engines = [engine];
          summary.readSources = [1];
          attempts.push({ engine, outcome: { status: 'results', count: 2 } });
          break;
        }
        summary.lookups = [{ queryIndex: 0, cached: false, attempts }];
      } else {
        summary.credits = 1;
        used += 1;
      }
      window.dispatchEvent(new CustomEvent('straggler-fixture-web-request', { detail: { query } }));
      if (!usingDirect || summary.engines?.length) {
        sources.push(
          {
            n: 1,
            title: 'Simulated source: overview',
            url: 'https://example.org/overview',
            domain: 'example.org',
            published_at: '2026-11-10',
          },
          {
            n: 2,
            title: 'Simulated source: reference',
            url: 'https://example.com/reference',
            domain: 'example.com',
            published_at: null,
          },
        );
      }
    }
    if (!error) {
      emit('web_search:completed', {
        turn_id: request.requestId,
        query,
        hits: sources,
        cached: false,
      });
    }
    const result = { webSearch: summary, sources };
    channel.onmessage({ content: '', reasoning: '', ...structuredClone(result) });
    if (provider !== 'direct')
      emit('web_search:quota', { provider, quota: { used, limit, resets_on: '2026-12-01' } });
    return result;
  }
  return { invoke, search };
}
