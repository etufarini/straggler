import { Settings, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Select from '../../components/Select';
import { formatBytes } from '../../domain/huggingFace';
import { searchLabel } from '../../domain/fileSearch';
import type { SearchGroup, SearchSettings } from '../../domain/fileSearch';
import type { Configuration, Confirmation } from '../../domain/types';
import type { SearchController } from './useFileSearch';
import type { HuggingFaceController } from '../huggingface/useHuggingFace';
import HuggingFaceBrowser from '../huggingface/HuggingFaceBrowser';
import HubDownloads from '../huggingface/HubDownloads';

export function SearchShortcut({ search, open }: { search: SearchController; open: () => void }) {
  const { status, busy, run, error } = search;
  return (
    <div className="file-search-shortcut">
      <button className="text-button" onClick={open}>
        File search{status ? ' · ' + searchLabel(status) : ''}
      </button>
      {status?.settings.enhanced && ['stopped', 'error'].includes(status.phase) && (
        <button
          className="secondary-button"
          disabled={busy}
          onClick={() => void run({ action: 'start' })}
        >
          Start embedding model
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export default function FileSearchSettings({
  search,
  config,
  hub,
  accept,
  token,
  confirm,
}: {
  search: SearchController;
  config: Configuration;
  hub: HuggingFaceController;
  accept: (c: Configuration) => void;
  token: () => void;
  confirm: (value: Confirmation) => void;
}) {
  const { status, run, busy, error } = search;
  const [draft, setDraft] = useState<SearchSettings>();
  const [showOthers, setShowOthers] = useState(false);
  const [downloads, setDownloads] = useState(false);
  if (!status) return <p role="status">{error || 'Reading file search settings…'}</p>;
  const settings = draft ?? status.settings;
  const running = ['loading', 'ready', 'stopping'].includes(status.phase);
  const models = config.models
    .filter((m) => !m.engram && !m.missingShard)
    .sort((a, b) => Number(!!b.embedding) - Number(!!a.embedding));
  const model = models.find((m) => m.path === settings.model);
  const changed =
    settings.model !== status.settings.model ||
    !!settings.startWithChat !== !!status.settings.startWithChat ||
    settings.device !== status.settings.device ||
    settings.enhanced !== status.settings.enhanced;
  function manage(group: SearchGroup) {
    confirm({
      title: 'Clear search data for ' + group + '?',
      destructive: true,
      actionLabel: 'Clear search data',
      text: 'Original files, chats and bot results are kept. Enhanced search rebuilds vectors on next use.',
      action: () => run({ action: 'clear', group }),
    });
  }
  if (downloads)
    return (
      <>
        <button className="text-button" onClick={() => setDownloads(false)}>
          Back to File search
        </button>
        <HuggingFaceBrowser
          initialKind="Embedding"
          controller={hub}
          config={config}
          onConfigured={accept}
          onTokenSettings={token}
        />
        <HubDownloads controller={hub} />
      </>
    );
  return (
    <div className="file-search-settings">
      {!running && settings.model && !model && (
        <p role="alert">Saved file unavailable. Choose another local GGUF.</p>
      )}
      <section className="model-settings-block">
        <div className="file-search-actions">
          <h2>Search method</h2>
          <span role="status">In use · {searchLabel(status)}</span>
        </div>
        <div className="search-methods" role="radiogroup" aria-label="Search method">
          {[false, true].map((enhanced) => (
            <label key={String(enhanced)}>
              <input
                type="radio"
                name="search-method"
                checked={settings.enhanced === enhanced}
                disabled={running || busy}
                onChange={() => setDraft({ ...settings, enhanced })}
              />
              <span>
                <strong>{enhanced ? 'Enhanced' : 'Standard'}</strong>
                <small>
                  {enhanced
                    ? 'Also find related ideas with a second local model.'
                    : 'Match words and phrases.'}
                </small>
              </span>
            </label>
          ))}
        </div>
        {changed && (
          <p role="status">Unsaved changes · Search continues with the saved settings.</p>
        )}
      </section>
      {(settings.enhanced || settings.model || running) && (
        <section className="model-settings-block">
          <div className="file-search-actions">
            <h2>Embedding model · {status.phase}</h2>
            <button className="text-button" onClick={() => setDownloads(true)}>
              Download models…
            </button>
          </div>
          <div className="setting-field">
            <label htmlFor="embedding-model">Local GGUF</label>
            <Select
              id="embedding-model"
              searchPlaceholder="Search embedding models"
              aria-label="Embedding model"
              alwaysSearch
              disabled={running || busy}
              value={settings.model}
              options={[
                { value: '', label: 'Choose a model' },
                ...models
                  .filter((m) => m.embedding || showOthers || m.path === settings.model)
                  .map((m) => ({
                    value: m.path,
                    label: m.label,
                    description: [
                      m.embedding ? 'Embedding candidate' : 'Unverified · Check compatibility',
                      m.sizeBytes != null && formatBytes(m.sizeBytes),
                    ]
                      .filter(Boolean)
                      .join(' · '),
                  })),
              ]}
              onChange={(model) => setDraft({ ...settings, model })}
            />
            {models.some((m) => !m.embedding) && (
              <button
                className="text-button"
                disabled={running || busy}
                aria-pressed={showOthers}
                onClick={() => setShowOthers(!showOthers)}
              >
                {showOthers ? 'Hide other models' : 'Show other models'}
              </button>
            )}
            {!models.some((m) => m.embedding) && !model && (
              <p className="field-help">
                No embedding models detected. Download one or check other models.
              </p>
            )}
            {model?.sizeBytes != null && (
              <p className="field-help">File size · {formatBytes(model.sizeBytes)}</p>
            )}
          </div>
          <details>
            <summary>
              Advanced settings · {settings.device}
              {settings.enhanced && settings.startWithChat ? ' · Starts with chat' : ''}
            </summary>
            <div className="setting-field">
              <label htmlFor="embedding-device">Device</label>
              <Select
                id="embedding-device"
                aria-label="Embedding device"
                disabled={running || busy}
                value={settings.device}
                options={[
                  { value: 'CPU', label: 'CPU' },
                  ...config.devices
                    .filter((d) => d.name !== 'CPU')
                    .map((d) => ({ value: d.name, label: d.label || d.name })),
                ]}
                onChange={(device) => setDraft({ ...settings, device })}
              />
            </div>
            {settings.enhanced && (
              <label>
                <input
                  type="checkbox"
                  disabled={running || busy}
                  checked={!!settings.startWithChat}
                  onChange={(event) =>
                    setDraft({ ...settings, startWithChat: event.target.checked })
                  }
                />{' '}
                Start embedding model with chat server
              </label>
            )}
          </details>
          {running && (
            <p className="field-help">
              Stop the embedding model to change search settings. Chat keeps running.
            </p>
          )}
        </section>
      )}
      <div className="file-search-actions">
        {changed ? (
          <>
            <button
              className="secondary-button"
              disabled={busy || (settings.enhanced && !model)}
              onClick={() => void run({ action: 'configure', settings })}
            >
              Save file search
            </button>
            <button className="text-button" onClick={() => setDraft(undefined)}>
              Discard
            </button>
          </>
        ) : running ? (
          <button
            className="secondary-button"
            disabled={busy}
            onClick={() => void run({ action: 'stop' })}
          >
            Stop embedding model
          </button>
        ) : (
          settings.model && (
            <button
              className="secondary-button"
              disabled={busy || !model}
              onClick={() => void run({ action: 'start' })}
            >
              Start embedding model
            </button>
          )
        )}
      </div>
      {(error || status.error) && <p role="alert">{error || status.error}</p>}
      <details>
        <summary>Search data</summary>
        <p className="field-help">
          Vectors stay on this computer. Temporary chats use memory only. Rebuilding takes place on
          next use.
        </p>
        {(['chats', 'projects', 'bots'] as const).map((group) => (
          <div key={group} className="file-search-actions">
            <strong>
              {group} · {formatBytes(status.sizes[group] ?? 0)}
            </strong>
            <button
              className="text-button"
              aria-label={'Clear and rebuild vectors for ' + group}
              disabled={busy || !status.sizes[group]}
              onClick={() => manage(group)}
            >
              Clear and rebuild
            </button>
          </div>
        ))}
      </details>
    </div>
  );
}

export function EmbeddingBadge({ search, open }: { search: SearchController; open: () => void }) {
  const { status, busy, run, error } = search;
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  function positionPanel() {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect || !panel.current) return;
    panel.current.style.top = rect.bottom + 8 + 'px';
    panel.current.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - 328)) + 'px';
  }
  useEffect(() => {
    function reposition() {
      if (panel.current?.matches(':popover-open')) positionPanel();
    }
    window.addEventListener('resize', reposition);
    return () => window.removeEventListener('resize', reposition);
  }, []);
  if (!status?.settings.model) return null;
  const running = ['loading', 'ready'].includes(status.phase);
  const phase = !running && (error || status.error) ? 'error' : status.phase;
  const mode = status.settings.enhanced && phase === 'ready' ? 'Enhanced' : 'Standard';
  const label = phase === 'loading' ? 'Starting' : phase.charAt(0).toUpperCase() + phase.slice(1);
  return (
    <>
      <button
        ref={trigger}
        className="local-badge embedding-badge"
        popoverTarget="embedding-control"
        title={'Embedding model · ' + label + ' · ' + searchLabel(status)}
      >
        <span className={'status-dot ' + phase} />
        File search ·{' '}
        {phase === 'error' || phase === 'loading' || phase === 'stopping' ? label : mode}
      </button>
      <div
        popover="auto"
        id="embedding-control"
        className="embedding-control"
        ref={panel}
        onBeforeToggle={positionPanel}
      >
        <div className="embedding-row">
          <strong>Embedding model</strong>
          <span role="status">
            {phase === 'loading' ? (
              <LoaderCircle aria-hidden size={14} className="embedding-spinner" />
            ) : (
              <span className={'status-dot ' + phase} />
            )}
            {label}
          </span>
        </div>
        <span className="embedding-name">{status.settings.model.split(/[\\/]/).pop()}</span>
        <dl>
          <dt>Device</dt>
          <dd>{status.settings.device}</dd>
          <dt>File search</dt>
          <dd>{phase === 'loading' ? 'Standard' : searchLabel(status)}</dd>
        </dl>
        {(error || status.error) && <p role="alert">{error || status.error}</p>}
        <div className="embedding-row">
          <button
            className="text-button"
            onClick={() => {
              panel.current?.hidePopover();
              open();
            }}
          >
            <Settings size={14} aria-hidden /> Settings
          </button>
          <button
            className="secondary-button"
            disabled={busy || phase === 'stopping' || !status.settings.model}
            onClick={() => void run({ action: running ? 'stop' : 'start' })}
          >
            {running ? 'Stop' : phase === 'error' ? 'Retry' : 'Start'} model
          </button>
        </div>
      </div>
    </>
  );
}
