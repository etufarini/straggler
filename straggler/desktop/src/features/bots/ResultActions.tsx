import Select from '../../components/Select';
import { useState } from 'react';
import { AlertCircle, GitMerge, RotateCw, ScanText, Undo2 } from 'lucide-react';
import type { Bot, Row } from './domain';
import { unreadReview } from './attention';
import { countLabel } from '../../domain/text';

type Pair = [string, string];
type Props = {
  bot: Bot;
  canRetry: boolean;
  retry: () => void;
  review?: () => void;
  merge: (from: string, into: string) => void;
  decide: (pair: Pair, restore: boolean) => void;
};

function PairReview({
  pair,
  rows,
  merge,
  decide,
}: Pick<Props, 'merge' | 'decide'> & { pair: Pair; rows: Row[] }) {
  const [keep, setKeep] = useState(pair[1]);
  const from = keep === pair[1] ? pair[0] : pair[1];
  return (
    <section className="pair-review">
      <div className="pair-sources">
        {pair.map((name) => {
          const files = rows.filter((row) => row.groups.includes(name));
          return (
            <details key={name}>
              <summary>
                {name} · {countLabel(files.length, 'file')}
              </summary>
              {files.map((row) => (
                <div key={row.id}>
                  <strong>{row.name}</strong>
                  <p>{row.answer || row.reason}</p>
                  {row.quote && <blockquote>{row.quote}</blockquote>}
                </div>
              ))}
            </details>
          );
        })}
      </div>
      <div className="bot-tools">
        <label>
          Keep name{' '}
          <Select
            aria-label="Keep name"
            value={keep}
            options={pair.map((name) => ({ value: name, label: name }))}
            onChange={setKeep}
          />
        </label>
        <button onClick={() => merge(from, keep)}>Review merge</button>
        <button onClick={() => decide(pair, false)}>Keep separate</button>
      </div>
    </section>
  );
}

export function ResultActions({ bot, canRetry, retry, review, merge, decide }: Props) {
  const failed = bot.rows.filter((row) => row.failure);
  const unread = review ? bot.rows.filter(unreadReview).length : 0;
  const [expanded, show] = useState(false);
  const suggestions = bot.suggestions ?? [];
  const dismissed = bot.dismissed ?? [];
  if (bot.stale || (!failed.length && !unread && !suggestions.length && !dismissed.length))
    return null;
  return (
    <>
      <div className="result-actions">
        {!!failed.length && (
          <section>
            <div>
              <AlertCircle size={18} />
              <strong>Incomplete analysis</strong>
            </div>
            <button disabled={!canRetry} onClick={retry}>
              <RotateCw size={16} />
              Retry {countLabel(failed.length, 'file')}
            </button>
            {!canRetry && <small>Wait for an available local model.</small>}
            <details>
              <summary>Show details</summary>
              {failed.map((row) => (
                <p key={row.id}>
                  {row.name} · {row.failure}
                </p>
              ))}
            </details>
          </section>
        )}
        {!!unread && (
          <section>
            <div>
              <ScanText size={18} />
              <strong>Needs your attention</strong>
            </div>
            <button onClick={review}>
              Review {unread} {unread === 1 ? 'result' : 'results'}
            </button>
          </section>
        )}
        {!!suggestions.length && (
          <section className="suggestion-action">
            <div>
              <GitMerge size={18} />
              <strong>Possible synonyms</strong>
            </div>
            <button aria-expanded={expanded} onClick={() => show(!expanded)}>
              {expanded ? 'Hide' : 'Review'} {suggestions.length}{' '}
              {suggestions.length === 1 ? 'suggestion' : 'suggestions'}
            </button>
          </section>
        )}
      </div>
      {expanded && !!suggestions.length && (
        <div className="pair-panel">
          <p>Expand a tag to compare its files. Keep separate hides the pair on future runs.</p>
          {suggestions.map((pair) => (
            <PairReview
              key={JSON.stringify(pair)}
              pair={pair}
              rows={bot.rows}
              merge={merge}
              decide={decide}
            />
          ))}
        </div>
      )}
      {!!dismissed.length && (
        <details className="pair-panel">
          <summary>Kept separate · {dismissed.length}</summary>
          {dismissed.map((pair) => (
            <div key={JSON.stringify(pair)} className="bot-tools">
              {pair.join(' · ')}
              <button onClick={() => decide(pair, true)}>
                <Undo2 size={15} />
                Restore suggestion
              </button>
            </div>
          ))}
        </details>
      )}
    </>
  );
}
