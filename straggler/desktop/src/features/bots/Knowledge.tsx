import { Folder, Paperclip, X } from 'lucide-react';
import { botService } from '../../services/desktop';
import type { Bot, Draft } from './domain';
import type { BotsState } from './useBots';

export function Knowledge({
  draft,
  change,
  perform,
}: {
  draft: Draft;
  change: (patch: Partial<Draft>) => void;
  perform: BotsState['perform'];
}) {
  const references = draft.references ?? [];
  function pick(folder: boolean) {
    void perform(async () => {
      const picked = await botService.pick(folder);
      if (picked)
        change({
          references: [
            ...references,
            { key: picked.key, source: picked.reference ?? picked.source },
          ],
        });
    });
  }
  return (
    <section className="bot-knowledge" aria-label="Knowledge">
      <h2>Knowledge</h2>
      <p>Optional references for this bot only. The bot consults them when analyzing your files.</p>
      {references.map(({ key, source }) => (
        <div className="bot-source" key={key}>
          {source.folder ? <Folder size={16} /> : <Paperclip size={16} />}
          <span>{source.name}</span>
          <button
            aria-label={'Remove ' + source.name}
            onClick={() => change({ references: references.filter((r) => r.key !== key) })}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      <div className="bot-tools">
        <button onClick={() => pick(false)}>
          <Paperclip size={16} />
          Add files
        </button>
        <button onClick={() => pick(true)}>
          <Folder size={16} />
          Add folder
        </button>
      </div>
    </section>
  );
}

export function KnowledgeSummary({ bot }: { bot: Bot }) {
  const labels = [...new Set(bot.rows.flatMap((row) => row.references ?? []))];
  if (!labels.length && !bot.references?.length) return null;
  return (
    <section className="bot-knowledge">
      {!!bot.skippedReferences && (
        <p role="status">Skipped unreadable or unsupported references · {bot.skippedReferences}</p>
      )}
      <details>
        <summary>Knowledge used · {labels.length} passages</summary>
        {labels.length ? (
          <ul>
            {labels.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        ) : (
          <p>No reference passages in the current results.</p>
        )}
      </details>
    </section>
  );
}
