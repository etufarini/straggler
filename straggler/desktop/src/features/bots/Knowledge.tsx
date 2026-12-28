import Select from '../../components/Select';
import type { WebSearchController } from '../websearch/useWebSearch';
import { searchEngineName } from '../../domain/webSearch';
import { Folder, Paperclip, X, Link } from 'lucide-react';
import { botService } from '../../services/desktop';
import type { Bot, Draft, Online } from './domain';
import type { BotsState } from './useBots';

export function Knowledge({
  draft,
  search,
  change,
  pick,
  picking,
}: {
  draft: Draft;
  search: WebSearchController;
  change: (patch: Partial<Draft>) => void;
  pick: (folder: boolean) => void;
  picking: boolean;
}) {
  const references = draft.references ?? [];
  const online: Online = draft.online ?? {
    urls: [],
    queries: [],
    provider: null,
    engines: [],
    manual: false,
    scheduled: false,
  };
  const { urls, queries } = online;
  const enabled = !!queries.length;
  const available = search.available && !!search.provider;
  const provider = search.provider?.id ?? null;
  const engines = provider === 'direct' ? search.engines : [];
  const recipients = engines.length
    ? engines.map((id) => searchEngineName(id, search.status?.directEngines)).join(', ')
    : search.provider?.name;
  const changed =
    enabled && (online.provider !== provider || engines.join() !== online.engines.join());
  function update(patch: Partial<Online>) {
    const value = { ...online, ...patch };
    change({
      online:
        !value.urls.length && !value.queries.length
          ? { ...value, scheduled: false, manual: false }
          : value,
    });
  }
  return (
    <section className="bot-knowledge" aria-label="Knowledge">
      <h2>Knowledge</h2>
      <Select
        aria-label="File search"
        value={draft.enhanced == null ? 'default' : draft.enhanced ? 'enhanced' : 'standard'}
        options={[
          { value: 'default', label: 'File search · Use global setting' },
          { value: 'standard', label: 'Standard' },
          { value: 'enhanced', label: 'Enhanced' },
        ]}
        onChange={(v) => change({ enhanced: v === 'default' ? null : v === 'enhanced' })}
      />
      <p className="field-help">
        Manage the model in Settings → File search. Scheduled runs use Standard if the model is
        unavailable.
      </p>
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
        <button disabled={picking} onClick={() => pick(false)}>
          <Paperclip size={16} />
          Add files
        </button>
        <button disabled={picking} onClick={() => pick(true)}>
          <Folder size={16} />
          Add folder
        </button>
        <button disabled={urls.length >= 10} onClick={() => update({ urls: [...urls, ''] })}>
          <Link size={16} />
          Add URL
        </button>
      </div>
      {urls.map((url, i) => (
        <div className="bot-tools" key={i}>
          <input
            type="url"
            aria-label={'Reference URL ' + (i + 1)}
            placeholder="https://example.org/guide"
            maxLength={1024}
            value={url}
            onChange={(event) =>
              update({ urls: urls.map((item, j) => (i === j ? event.target.value : item)) })
            }
          />
          <button
            aria-label={'Remove URL ' + (i + 1)}
            onClick={() => update({ urls: urls.filter((_, j) => i !== j) })}
          >
            <X size={16} />
          </button>
        </div>
      ))}
      {!!urls.length && (
        <p>
          Straggler opens these public HTTPS pages directly. Leave out credentials, query parameters
          and fragments.
        </p>
      )}
      <label>
        <input
          type="checkbox"
          checked={enabled}
          disabled={!available && !enabled}
          onChange={(e) =>
            update(
              e.target.checked
                ? { queries: [''], provider, engines }
                : { queries: [], provider: null, engines: [], sites: [], limit: null },
            )
          }
        />{' '}
        Web search
      </label>
      {!available && <p>Choose a service in Settings → Web search to search by topic.</p>}
      {enabled && (
        <>
          {changed && available ? (
            <p role="status">
              Search settings changed.{' '}
              <button onClick={() => update({ provider, engines })}>Allow {recipients}</button>
            </p>
          ) : (
            available && (
              <p>
                Only these topics go to {recipients}. Providers may store searches or charge
                credits. Keep private details out.
              </p>
            )
          )}
          <label>
            Public search topics · up to five, one per line
            <textarea
              rows={2}
              placeholder="Example: plain language guidelines"
              value={queries.join('\n')}
              onChange={(event) => update({ queries: event.target.value.split('\n') })}
            />
          </label>
        </>
      )}
      {(enabled || !!urls.length) && (
        <>
          <p>
            {online.manual
              ? 'Use Refresh knowledge on the saved bot to update online sources.'
              : 'Online sources refresh before a manual run if older than a day.'}{' '}
            Previews and retries use saved online sources only.
          </p>
          <details>
            <summary>Update options</summary>
            {enabled && (
              <>
                <label>
                  Searches per update{' '}
                  <select
                    value={online.limit ?? 5}
                    onChange={(event) => update({ limit: Number(event.target.value) })}
                  >
                    {[1, 2, 3, 4, 5].map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Allowed search results · one host per line
                  <textarea
                    rows={2}
                    placeholder="docs.example.org"
                    value={online.sites?.join('\n') ?? ''}
                    onChange={(event) =>
                      update({ sites: event.target.value ? event.target.value.split('\n') : [] })
                    }
                  />
                </label>
                <p>
                  Leave blank for all sites. Straggler filters results locally by exact host name.
                  Pages added by URL are separate.
                </p>
              </>
            )}
            <label>
              <input
                type="checkbox"
                checked={online.manual}
                onChange={(e) => update({ manual: e.target.checked, scheduled: false })}
              />{' '}
              Refresh online sources manually only
            </label>
            {!online.manual && (
              <label>
                <input
                  type="checkbox"
                  checked={online.scheduled}
                  onChange={(e) => update({ scheduled: e.target.checked })}
                />{' '}
                Allow online updates on scheduled runs
              </label>
            )}
          </details>
        </>
      )}
    </section>
  );
}

export function KnowledgeSummary({ bot, state }: { bot: Bot; state: BotsState }) {
  const online = !!bot.online?.urls.length || !!bot.online?.queries.length;
  const status = bot.knowledgeStatus;
  const labels = [...new Set(bot.rows.flatMap((row) => row.references ?? []))];
  if (!online && !labels.length && !bot.references?.length) return null;
  return (
    <section className="bot-knowledge">
      {online && (
        <div className="bot-tools">
          <span>
            {status?.updated
              ? 'Oldest web update · ' + new Date(status.updated).toLocaleString()
              : 'No saved web updates'}
          </span>
          <button
            disabled={!!state.job}
            onClick={() =>
              void state.perform(() =>
                botService.request({ action: 'refreshKnowledge', id: bot.id }),
              )
            }
          >
            Refresh knowledge
          </button>
        </div>
      )}
      {status?.notice && <p role="status">{status.notice}</p>}
      {bot.searchUsed && <p>File search · {bot.searchUsed}</p>}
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
