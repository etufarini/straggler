import ReplacePrompts from './ReplacePrompts';
import { useListSelection } from '../../app/useListSelection';
import type { Setup } from '../settings/configurations';
import { useState } from 'react';
import { Copy, Download, Pencil, Trash2 } from 'lucide-react';
import ActionMenu from '../../components/ActionMenu';
import Select from '../../components/Select';
import Feedback from '../../components/Feedback';
import { ConfirmationFrame } from '../../app/ConfirmationDialog';
import type { Confirmation } from '../../domain/types';
import type { PresetText, SystemPromptPreset } from '../../domain/systemPrompts';
import { availablePresetName } from '../../domain/systemPrompts';
import { errorDetail } from '../../domain/errors';
import { choosePromptImport, exportPromptPresets } from '../../services/desktop';
import { PresetDialogFocus, usePromptPresets } from './PromptPresets';

export default function SystemPromptsSettings({
  confirm,
  entries,
}: {
  entries: Record<string, Setup>;
  confirm: (value: Confirmation) => void;
}) {
  const controller = usePromptPresets();
  const { presets, ready, error } = controller;
  const selection = useListSelection('presets', presets, !ready);
  const [editing, setEditing] = useState(false);
  const [undo, setUndo] = useState<{
    before: SystemPromptPreset[];
    after: SystemPromptPreset[];
  } | null>(null);
  const selectedIds = new Set(selection.selected.map((item) => item.id));
  const links = Object.entries(entries)
    .filter(([, setup]) => setup.promptId && selectedIds.has(setup.promptId))
    .map(([name]) => name);
  function undoSummary(before: SystemPromptPreset[], after: SystemPromptPreset[]) {
    const previous = new Map(before.map((item) => [item.id, item]));
    const current = new Set(after.map((item) => item.id));
    const affected = new Set<string>();
    const lines = before
      .filter((item) => !current.has(item.id))
      .map((item) => 'Restore ' + item.name + ' as an independent preset');
    for (const item of after) {
      const old = previous.get(item.id);
      if (old?.prompt === item.prompt) continue;
      affected.add(item.id);
      lines.push((old ? 'Revert ' : 'Delete copy ') + item.name);
    }
    for (const [name, setup] of Object.entries(entries)) {
      if (setup.promptId && affected.has(setup.promptId))
        lines.push('Linked configuration: ' + name);
    }
    return lines.join('\n');
  }
  async function apply(next: SystemPromptPreset[]) {
    await controller.batch(presets, next);
    setUndo({ before: presets, after: next });
    setNotice('Presets updated.');
    setEditing(false);
    selection.exit();
  }
  function review(operation: 'Duplicate' | 'Delete' | 'Export') {
    const deleting = operation === 'Delete';
    const next = presets.filter((item) => !deleting || !selectedIds.has(item.id));
    const lines = selection.selected.map((item) => {
      if (operation !== 'Duplicate') return item.name;
      const name = availablePresetName(item.name, next);
      const now = Date.now();
      next.push({ ...item, name, id: crypto.randomUUID(), createdAt: now, updatedAt: now });
      return item.name + ' → ' + name;
    });
    if (deleting)
      lines.push(
        'Chats and projects keep their copies. Linked configurations keep the last saved text. Undo restores presets without reattaching links.',
        ...links.map((name) => 'Linked: ' + name),
      );
    if (operation === 'Export')
      lines.push('The JSON file contains unencrypted prompt text. Save it somewhere private.');
    confirm({
      title: operation + ' ' + selection.selected.length + ' presets?',
      text: lines.join('\n'),
      actionLabel: operation + ' selected',
      destructive: deleting,
      action: async () => {
        if (operation === 'Export') {
          if (await exportPromptPresets(selection.selected)) {
            setNotice('Presets exported.');
            selection.exit();
          }
        } else await apply(next);
      },
    });
  }
  const [failure, setFailure] = useState('');
  const [notice, setNotice] = useState('');
  const [preview, setPreview] = useState<PresetText[] | null>(null);
  async function perform(action: () => Promise<void>) {
    setFailure('');
    try {
      await action();
    } catch (error) {
      setFailure(errorDetail(error).message);
    }
  }
  async function exportPresets(values: SystemPromptPreset[]) {
    if (await exportPromptPresets(values)) setNotice('Presets exported.');
  }
  return (
    <>
      <div className="row-actions">
        {selection.search}
        {selection.button}
        {!selection.active && (
          <>
            <button className="primary-button" disabled={!ready} onClick={() => controller.edit()}>
              New preset
            </button>
            <button
              disabled={!ready}
              onClick={() =>
                void perform(async () => {
                  const values = await choosePromptImport();
                  if (values) setPreview(values);
                })
              }
            >
              Import…
            </button>
            <button
              disabled={!ready || !presets.length}
              onClick={() => void perform(() => exportPresets(presets))}
            >
              Export all…
            </button>
          </>
        )}
      </div>
      {undo && !selection.active && (
        <button
          className="text-button"
          onClick={() =>
            confirm({
              title: 'Undo preset changes?',
              text: undoSummary(undo.before, undo.after),
              destructive: undo.before.length <= undo.after.length,
              actionLabel: 'Undo',
              action: async () => {
                await controller.batch(undo.after, undo.before);
                setUndo(null);
                setNotice('Preset changes undone.');
              },
            })
          }
        >
          Undo
        </button>
      )}
      {selection.bar(
        <>
          <button onClick={() => setEditing(!editing)}>Replace text…</button>
          <button onClick={() => review('Duplicate')}>Duplicate</button>
          <button onClick={() => review('Export')}>Export…</button>
          <button
            className="selection-delete"
            ref={selection.remove}
            onClick={() => review('Delete')}
          >
            Delete
          </button>
        </>,
      )}
      {editing && !!selection.selected.length && (
        <ReplacePrompts
          presets={presets}
          selectedIds={selectedIds}
          entries={entries}
          confirm={confirm}
          key={JSON.stringify(selection.selected.map((row) => row.id))}
          apply={apply}
          close={() => setEditing(false)}
        />
      )}
      {!!presets.length && !selection.visible.length && <p>No matching presets.</p>}
      {(error || failure) && (
        <Feedback title="Couldn’t update system prompts" details={error || failure}>
          Your saved presets are kept.{' '}
          <button onClick={() => void controller.reload()}>Reload presets</button>
        </Feedback>
      )}
      {notice && (
        <p role="status" className="success-message">
          {notice}
        </p>
      )}
      {ready && !presets.length && (
        <p className="field-help">Save prompts you use often and reuse them in any chat.</p>
      )}
      <ul
        className="preset-list collection-list"
        onKeyDown={selection.keyDown}
        aria-label="System prompt presets"
      >
        {selection.visible.map((preset) =>
          selection.active ? (
            <li key={preset.id}>{selection.row(preset, <small>{preset.description}</small>)}</li>
          ) : (
            <li
              onClickCapture={selection.modifier(preset.id)}
              key={preset.id}
              className="preset-card"
            >
              <div>
                <h3>{preset.name}</h3>
                {preset.description && <p>{preset.description}</p>}
                <p className="preset-preview">{preset.prompt.split('\n')[0] || 'Empty prompt'}</p>
              </div>
              <ActionMenu
                label={`Options for ${preset.name}`}
                title="Preset options"
                controlId={`preset-options-${preset.id}`}
                items={[
                  {
                    label: 'Edit',
                    icon: <Pencil size={14} />,
                    controlId: 'preset-edit',
                    onSelect: () => controller.edit(preset, preset.id),
                  },
                  {
                    label: 'Duplicate',
                    icon: <Copy size={14} />,
                    controlId: 'preset-duplicate',
                    onSelect: () =>
                      void perform(() =>
                        controller.save({
                          ...preset,
                          name: availablePresetName(preset.name, presets),
                        }),
                      ),
                  },
                  {
                    label: 'Export…',
                    icon: <Download size={14} />,
                    controlId: 'preset-export',
                    onSelect: () => void perform(() => exportPresets([preset])),
                  },
                  {
                    label: 'Delete',
                    icon: <Trash2 size={14} />,
                    controlId: 'preset-delete',
                    destructive: true,
                    onSelect: () =>
                      confirm({
                        title: `Delete “${preset.name}”?`,
                        text: 'Linked configurations keep a copy of the prompt. Chats and projects keep their copied instructions.',
                        actionLabel: 'Delete preset',
                        destructive: true,
                        action: () => controller.remove(preset.id),
                      }),
                  },
                ]}
              />
            </li>
          ),
        )}
      </ul>
      {preview && (
        <ImportPreview
          presets={preview}
          close={() => setPreview(null)}
          imported={() => setNotice('Presets imported.')}
        />
      )}
    </>
  );
}

function ImportPreview({
  presets,
  close,
  imported,
}: {
  presets: PresetText[];
  close: () => void;
  imported: () => void;
}) {
  const controller = usePromptPresets();
  const [choices, setChoices] = useState(
    presets.map((preset) => ({ preset, selected: true, replace: false })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function accept() {
    setBusy(true);
    try {
      await controller.importPresets(
        choices
          .filter((choice) => choice.selected)
          .map(({ preset, replace }) => ({ preset, replace })),
      );
      imported();
      close();
    } catch (error) {
      setError(errorDetail(error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <PresetDialogFocus
      close={() => {
        if (!busy) close();
      }}
    >
      <ConfirmationFrame project role="dialog" title="Import system prompts" busy={busy}>
        <p>Choose which presets to import. Only the system prompt is imported.</p>
        <div className="preset-import-list">
          {choices.map((choice, index) => {
            const conflict =
              controller.presets.some(
                (p) => p.name.toLowerCase() === choice.preset.name.toLowerCase(),
              ) ||
              choices
                .slice(0, index)
                .some(
                  (p) =>
                    p.selected && p.preset.name.toLowerCase() === choice.preset.name.toLowerCase(),
                );
            return (
              <section key={index}>
                <label>
                  <input
                    type="checkbox"
                    checked={choice.selected}
                    disabled={busy}
                    onChange={(event) =>
                      setChoices((values) =>
                        values.map((v, i) =>
                          i === index ? { ...v, selected: event.target.checked } : v,
                        ),
                      )
                    }
                  />{' '}
                  {choice.preset.name}
                </label>
                {choice.preset.description && <p>{choice.preset.description}</p>}
                <pre>{choice.preset.prompt || 'Empty prompt'}</pre>
                {conflict && (
                  <label className="setting-field">
                    <span>A preset with this name already exists</span>
                    <Select
                      aria-label={`Name conflict for ${choice.preset.name}`}
                      disabled={busy || !choice.selected}
                      value={choice.replace ? 'replace' : 'keep'}
                      options={[
                        { value: 'keep', label: 'Keep both' },
                        { value: 'replace', label: 'Replace' },
                      ]}
                      onChange={(value) =>
                        setChoices((values) =>
                          values.map((v, i) =>
                            i === index ? { ...v, replace: value === 'replace' } : v,
                          ),
                        )
                      }
                    />
                  </label>
                )}
              </section>
            );
          })}
        </div>
        {error && (
          <Feedback title="Couldn’t import presets" details={error}>
            Your saved presets are kept. Check the file and try again.
          </Feedback>
        )}
        <div className="panel-actions">
          <button disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={busy || !choices.some((c) => c.selected)}
            onClick={() => void accept()}
          >
            Import selected
          </button>
        </div>
      </ConfirmationFrame>
    </PresetDialogFocus>
  );
}
