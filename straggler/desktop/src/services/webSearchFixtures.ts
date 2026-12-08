import type { Delta, UiPreferences } from '../domain/types';
import { enabledDirectEngines } from '../domain/webSearch';
import type { WebSearchStatus, WebSearchTurn, WebSource } from '../domain/webSearch';

// Deliberately synthetic: no keychain access, remote search, page request or inference.
export function createWebSearchFixture(scenario: string) {
  const direct = scenario.startsWith('web-direct');
  let saved =
    scenario.startsWith('web-') &&
    ![
      'web-no-key',
      'web-direct',
      'web-direct-blocked',
      'web-direct-expanded',
      'web-direct-engines',
      'web-direct-wikipedia',
    ].includes(scenario);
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
      directEngines: direct
        ? [
            { id: 'duck_duck_go', name: 'DuckDuckGo', configurable: true },
            { id: 'keenable', name: 'Keenable', configurable: true },
            { id: 'exa', name: 'Exa', configurable: true },
            { id: 'parallel', name: 'Parallel', configurable: true },
            { id: 'wiby', name: 'Wiby', configurable: false },
            { id: 'search_my_site', name: 'Search My Site', configurable: false },
            { id: 'wikipedia', name: 'Wikipedia', configurable: false },
          ]
        : [],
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
      available: selected === 'direct' || saved,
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
      emit('web_search:status-checked', args.refresh === true);
      return status();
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
      webSearchParallelOnce?: boolean;
    },
    channel: { onmessage: (delta: Delta) => void },
  ): Promise<Partial<Delta>> {
    window.dispatchEvent(
      new CustomEvent('straggler-fixture-chat-web-enabled', { detail: request.webSearch === true }),
    );
    if (!request.webSearch) return {};
    const provider = request.webSearchProvider || status().selected;
    const query = request.webSearchQuery || 'Demonstration query';
    const summary: WebSearchTurn = {
      queries: [query],
      provider,
      credits: 0,
      fallback: scenario === 'web-no-tools',
      errors: [],
      activeQuery: query,
    };
    channel.onmessage({
      content: '',
      reasoning: '',
      webSearch: structuredClone(summary),
      sources: [],
    });
    emit('web_search:started', { turn_id: request.requestId, query });
    await new Promise((resolve) => setTimeout(resolve, 250));
    delete summary.activeQuery;
    const enabled = enabledDirectEngines(preferences());
    const parallel =
      provider === 'direct' &&
      scenario === 'web-direct-blocked' &&
      (request.webSearchParallelOnce || enabled.includes('parallel'));
    const emptyDirect = provider === 'direct' && scenario === 'web-direct-blocked' && !parallel;
    const error =
      provider === 'direct'
        ? scenario === 'web-direct-error'
          ? 'duck_duck_go_blocked'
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
    const sources: WebSource[] = [];
    if (error) {
      summary.errors.push(error);
      emit('web_search:failed', { turn_id: request.requestId, error_kind: error });
    } else if (emptyDirect) {
      summary.lookups = [
        {
          queryIndex: 0,
          cached: false,
          attempts: [
            { engine: 'duck_duck_go', outcome: { status: 'blocked' } },
            { engine: 'wiby', outcome: { status: 'noResults' } },
            { engine: 'search_my_site', outcome: { status: 'noResults' } },
            { engine: 'wikipedia', outcome: { status: 'noUsableResults' } },
          ],
        },
      ];
    } else {
      if (provider === 'direct') {
        summary.engines = [
          scenario === 'web-direct-expanded'
            ? 'search_my_site'
            : parallel
              ? 'parallel'
              : scenario === 'web-direct-wikipedia'
                ? 'wikipedia'
                : 'wiby',
        ];
        if (parallel) {
          summary.lookups = [
            {
              queryIndex: 0,
              cached: false,
              attempts: [
                ...(request.webSearchParallelOnce
                  ? []
                  : [{ engine: 'duck_duck_go', outcome: { status: 'blocked' } } as const]),
                { engine: 'parallel', outcome: { status: 'results', count: 2 } },
              ],
            },
          ];
        }
        if (scenario === 'web-direct-engines') {
          const attempts: NonNullable<WebSearchTurn['lookups']>[number]['attempts'] = [];
          for (const engine of enabled) {
            if (engine === 'exa') {
              attempts.push({ engine, outcome: { status: 'results', count: 2 } });
              break;
            }
            attempts.push({
              engine,
              outcome: { status: engine === 'keenable' ? 'rateLimited' : 'blocked' },
            });
          }
          summary.engines = ['exa'];
          summary.lookups = [{ queryIndex: 0, cached: false, attempts }];
        }
        summary.readSources = [1];
      } else {
        summary.credits = 1;
        used += 1;
      }
      sources.push(
        {
          n: 1,
          title:
            scenario === 'web-direct-expanded'
              ? 'Simulated independent article'
              : 'Simulated source: overview',
          url:
            scenario === 'web-direct-expanded'
              ? 'https://example.net/article'
              : 'https://example.org/overview',
          domain: scenario === 'web-direct-expanded' ? 'example.net' : 'example.org',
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
      window.dispatchEvent(new CustomEvent('straggler-fixture-web-request', { detail: { query } }));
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
