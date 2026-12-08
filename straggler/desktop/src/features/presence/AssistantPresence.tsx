import { useEffect, useRef, useState } from 'react';
import { OrbRenderer } from './renderers/OrbRenderer';
import type { PresenceState } from '../../domain/presence';
import type { GenerationMetrics } from '../../domain/types';
import { presenceLabels } from '../../domain/presence';
import { watchWindowVisibility } from '../../services/desktop';

export default function AssistantPresence({
  state,
  metrics,
  size,
  provider,
  cloud = false,
}: {
  state: PresenceState;
  metrics?: GenerationMetrics;
  size: number;
  provider?: string;
  cloud?: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const renderer = useRef<OrbRenderer | null>(null);
  const [visualError, setVisualError] = useState('');
  useEffect(() => {
    const host = stage.current;
    if (!host) return;
    let windowVisible = true;
    let disposed = false;
    let stopWatching: (() => void) | undefined;
    let visual: OrbRenderer | undefined;
    let observer: ResizeObserver | undefined;
    const visibility = () => visual?.setPaused(document.hidden || !windowVisible);
    const visibilityError = () => {
      if (!disposed) setVisualError('Window visibility could not be monitored.');
    };
    try {
      visual = new OrbRenderer(host);
      renderer.current = visual;
      observer = new ResizeObserver(() => visual?.resize(host.clientWidth));
      observer.observe(host);
      visibility();
      document.addEventListener('visibilitychange', visibility);
      void watchWindowVisibility((visible) => {
        windowVisible = visible;
        visibility();
      }, visibilityError)
        .then((unlisten) => {
          if (disposed) unlisten();
          else stopWatching = unlisten;
        })
        .catch(visibilityError);
    } catch {
      setVisualError('Visualization unavailable.');
    }
    return () => {
      disposed = true;
      stopWatching?.();
      document.removeEventListener('visibilitychange', visibility);
      observer?.disconnect();
      visual?.destroy();
      renderer.current = null;
    };
  }, []);
  useEffect(() => {
    renderer.current?.setState(state);
  }, [state]);
  const value = (number: number | undefined, unit: string, scale = 1) =>
    number === undefined
      ? '—'
      : `${(number / scale).toLocaleString('en-US', { maximumFractionDigits: 1 })}${unit}`;
  return (
    <div className="assistant-presence" data-state={state}>
      <div
        className="presence-stage"
        ref={stage}
        data-cloud={cloud || undefined}
        aria-hidden="true"
        style={{ width: size, height: size }}
      />
      <div className="presence-caption">
        <strong>Straggler</strong>
        <span>{presenceLabels[state].label}</span>
      </div>
      <div className="presence-rail-status">{presenceLabels[state].short}</div>
      {visualError && <p className="presence-note">{visualError}</p>}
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
