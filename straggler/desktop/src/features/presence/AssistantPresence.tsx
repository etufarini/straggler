import type { PresenceState } from '../../domain/presence';
import type { GenerationMetrics } from '../../domain/types';
import { presenceLabels } from '../../domain/presence';
export default function AssistantPresence({
  state,
  metrics,
  provider,
}: {
  state: PresenceState;
  metrics?: GenerationMetrics;
  provider?: string;
}) {
  const value = (number: number | undefined, unit: string, scale = 1) =>
    number === undefined
      ? '—'
      : `${(number / scale).toLocaleString('en-US', { maximumFractionDigits: 1 })}${unit}`;
  return (
    <div className="assistant-presence" data-state={state}>
      <div className="presence-caption">
        <strong>Chat details</strong>
        <span>{presenceLabels[state].label}</span>
      </div>
      {state !== 'offline' && (
        <section className="presence-section" aria-label="Response statistics">
          <h2>This response</h2>
          <dl className="presence-stats">
            <div>
              <dt>Speed</dt>
              <dd title={`Tokens per second, reported by ${provider ?? 'llama-server'}`}>
                {value(metrics?.tokensPerSecond, ' t/s')}
              </dd>
            </div>
            <div>
              <dt>Tokens</dt>
              <dd>{value(metrics?.outputTokens, '')}</dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd title={`Generation time, reported by ${provider ?? 'llama-server'}`}>
                {value(metrics?.generationMs, ' s', 1000)}
              </dd>
            </div>
            {metrics?.firstTokenMs !== undefined && (
              <div>
                <dt>First token</dt>
                <dd>{value(metrics.firstTokenMs, ' ms')}</dd>
              </div>
            )}
            {metrics?.prefillPerSecond !== undefined && (
              <div>
                <dt>Prefill</dt>
                <dd>{value(metrics.prefillPerSecond, ' t/s')}</dd>
              </div>
            )}
            {metrics?.prefillTokens !== undefined && (
              <div>
                <dt>Processed</dt>
                <dd>{value(metrics.prefillTokens, '')}</dd>
              </div>
            )}
            {metrics?.cachedTokens !== undefined && (
              <div>
                <dt>Cached</dt>
                <dd>{value(metrics.cachedTokens, '')}</dd>
              </div>
            )}
            {metrics?.cost !== undefined && (
              <div>
                <dt>Cost</dt>
                <dd
                  title={
                    metrics.costCurrency
                      ? 'Reported by the service'
                      : 'Reported by the service; currency not listed'
                  }
                >
                  {metrics.cost.toLocaleString('en-US', { maximumSignificantDigits: 6 })}
                  {metrics.costCurrency ? ` ${metrics.costCurrency}` : ''}
                </dd>
              </div>
            )}
          </dl>
        </section>
      )}
    </div>
  );
}
