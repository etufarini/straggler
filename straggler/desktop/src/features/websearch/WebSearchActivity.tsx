import { LoaderCircle } from 'lucide-react';
import Feedback from '../../components/Feedback';
import { searchEngineName, searchOutcomeLabel, webSearchError } from '../../domain/webSearch';
import type { WebSearchRetry } from '../../domain/webSearch';
import type { Message } from '../../domain/types';
import type { WebSearchController } from './useWebSearch';

export default function WebSearchActivity({
  message,
  search,
  onSettings,
  onRetry,
}: {
  message: Message;
  search: WebSearchController;
  onSettings: (field: string) => void;
  onRetry?: (provider: WebSearchRetry) => void;
}) {
  const turn = message.webSearch;
  if (!turn) return null;
  const busy = message.status === 'streaming';
  const pageName = (n: number) =>
    message.sources?.find((source) => source.n === n)?.title ?? String(n);
  const sourceCount = message.sources?.length ?? 0;
  const includesWikipedia = turn.engines?.includes('wikipedia');
  const wikipediaOnly = includesWikipedia && turn.engines?.length === 1;
  const active = busy && (turn.activeQuery || turn.activeUrl);
  const interrupted = !busy && (turn.activeQuery || turn.activeUrl);
  const lookups = turn.lookups ?? [];
  const readCount = turn.readSources?.length ?? 0;
  const directNeedsRecovery =
    !busy &&
    !interrupted &&
    lookups.length > 0 &&
    (!sourceCount || wikipediaOnly || (!readCount && !!turn.unreadSources?.length));
  const engineName = (id: string) => searchEngineName(id, search.status?.directEngines);
  const lastAttempts =
    !busy && !interrupted && !sourceCount ? (lookups.at(-1)?.attempts ?? []) : [];
  let activity = wikipediaOnly ? 'Wikipedia background only' : 'Searched the web';
  if (active) {
    activity = turn.activeQuery ? 'Searching the web' : 'Reading a source';
  } else if (interrupted) {
    activity = 'Web search interrupted';
  } else if (!sourceCount) {
    if (turn.errors.length > 0) activity = 'Web search failed';
    else if (lookups.length > 0) {
      const responded = lookups.some(({ attempts }) =>
        attempts.some(({ outcome }) =>
          ['noResults', 'noUsableResults', 'results'].includes(outcome.status),
        ),
      );
      activity = responded ? 'No usable web sources' : 'Web search unavailable';
    } else activity = 'No web results';
  }
  const provider = search.status?.providers.find((service) => service.id === turn.provider);
  const usesCredits = !!provider?.signupUrl || turn.credits > 0;
  const quota = provider?.signupUrl ? search.status?.quota : null;
  const alternate =
    onRetry && provider
      ? search.status?.providers.find(
          (service) =>
            service.id !== provider.id &&
            (service.id === 'direct' ? search.engines.length > 0 : search.status?.saved),
        )
      : undefined;
  return (
    <>
      <div className="visually-hidden" role="status">
        {active && (turn.activeQuery ? `Searching the web for “${turn.activeQuery}”` : activity)}
      </div>
      {turn.queries.length > 0 && (
        <details className="reasoning web-search-activity">
          <summary>
            {active && <LoaderCircle size={14} className="web-spinner" aria-hidden="true" />}
            {activity}
            {provider && ` with ${provider.name}`} · {turn.queries.length}{' '}
            {turn.queries.length === 1 ? 'search' : 'searches'} · {sourceCount}{' '}
            {sourceCount === 1 ? 'source' : 'sources'}
            {sourceCount > 0 && !active && ` · ${readCount} read`}
            {usesCredits && ` · ${turn.credits} ${turn.credits === 1 ? 'credit' : 'credits'}`}
          </summary>
          <ul>
            {turn.queries.map((query, index) => {
              const lookup = lookups.find(({ queryIndex }) => queryIndex === index);
              return (
                <li key={index}>
                  {query}
                  {lookup?.cached && <small className="field-help"> · From cache</small>}
                  {lookup && (
                    <ul className="web-search-engines">
                      {lookup.attempts.map(({ engine, outcome }) => (
                        <li key={engine}>
                          <span>{engineName(engine)}</span>
                          <small className="field-help">{searchOutcomeLabel(outcome)}</small>
                        </li>
                      ))}
                    </ul>
                  )}
                  {index === turn.queries.length - 1 && turn.activeQuery && (
                    <small className="field-help">
                      {' · '}
                      {busy ? 'Waiting for results' : 'Interrupted'}
                    </small>
                  )}
                </li>
              );
            })}
          </ul>
          {lookups.length === 0 && !!turn.engines?.length && (
            <p className="field-help">Search engines: {turn.engines.map(engineName).join(', ')}</p>
          )}
          {active && turn.activeUrl && <p className="field-help">Reading {turn.activeUrl}</p>}
          {!!turn.readSources?.length && (
            <p className="field-help">Pages read: {turn.readSources.map(pageName).join(', ')}</p>
          )}
          {!!turn.unreadSources?.length && (
            <p className="field-help">
              Pages unavailable: {turn.unreadSources.map(pageName).join(', ')}
            </p>
          )}
          {includesWikipedia && (
            <p className="field-help">
              {wikipediaOnly
                ? 'Wikipedia provides background. Current information could not be verified.'
                : 'Wikipedia sources provide background.'}
            </p>
          )}
          {turn.fallback && sourceCount > 0 && (
            <p className="field-help">
              This model can’t call tools, so Straggler ran one search with your message and gave
              the results to the model.
            </p>
          )}
          {quota?.limit && quota.used / quota.limit >= 0.8 ? (
            <p className="field-help">
              {quota.used.toLocaleString('en-US')} of {quota.limit.toLocaleString('en-US')} credits
              used this month.
            </p>
          ) : null}
        </details>
      )}
      {lastAttempts.length > 0 && (
        <p className="field-help">
          {lastAttempts
            .map(({ engine, outcome }) => `${engineName(engine)}: ${searchOutcomeLabel(outcome)}`)
            .join(' · ')}
        </p>
      )}
      {directNeedsRecovery && onRetry && (
        <div className="row-actions">
          {alternate && (
            <button type="button" onClick={() => onRetry(alternate)}>
              Retry with {alternate.name}
            </button>
          )}
          <button type="button" onClick={() => onSettings('direct-search-engines')}>
            Change search engines
          </button>
        </div>
      )}
      {turn.errors.map((error) => (
        <Feedback
          key={error}
          title={webSearchError(error, provider?.name)}
          severity="warning"
          actions={
            alternate && onRetry && error !== 'offline' ? (
              <button type="button" onClick={() => onRetry(alternate)}>
                Retry with {alternate.name}
              </button>
            ) : (
              <button
                type="button"
                onClick={() =>
                  onSettings(
                    provider?.id === 'direct' && error !== 'duck_duck_go_blocked'
                      ? 'direct-search-engines'
                      : 'web-search-key',
                  )
                }
              >
                {error === 'duck_duck_go_blocked' && !search.status?.saved
                  ? 'Set up Tavily'
                  : 'Open Web search settings'}
              </button>
            )
          }
        >
          {error === 'duck_duck_go_blocked' &&
            'The fallback engines could not provide usable sources. '}
          {sourceCount > 0
            ? 'The response can still use the sources already found.'
            : 'This answer continues without web search.'}
          {error === 'quota_exhausted' && quota?.resets_on
            ? ` Credits reset on ${quota.resets_on}.`
            : ''}
        </Feedback>
      ))}
    </>
  );
}
