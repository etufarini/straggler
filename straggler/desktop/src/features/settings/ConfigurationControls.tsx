import BatchConfigurationEditor from './BatchConfigurationEditor';
import { useListSelection } from '../../app/useListSelection';
import { exportConfigurations } from '../../services/desktop';
import type { SetupChange } from './configurations';
import ActionMenu from '../../components/ActionMenu';
import ConfigurationDetails from './ConfigurationDetails';
import StatusChip from '../../components/StatusChip';
import { Save, ChevronDown, BookMarked, Pencil, Copy, Download, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { ConfirmationFrame } from '../../app/ConfirmationDialog';
import Feedback from '../../components/Feedback';
import Select from '../../components/Select';
import { fileName, type Configuration } from '../../domain/types';
import { PresetDialogFocus } from '../prompts/PromptPresets';
import {
  capture,
  configurationBadges,
  includedParts,
  type Setup,
  parts,
  partLabels,
  summaries,
  type Part,
} from './configurations';
import type { ConfigurationController, Editor } from './useConfigurations';

type Props = { library: ConfigurationController; config: Configuration };
export function ConfigurationPicker({
  library,
  modelName,
}: {
  library: ConfigurationController;
  modelName: string;
}) {
  const { name, options, busy, modified, choose, lastLaunch } = library;
  return (
    <div className="setup-picker">
      <Select
        aria-label="Configuration"
        title={name || modelName}
        aria-disabled={busy}
        searchPlaceholder="Search configurations"
        allowReselect
        value={name ?? ''}
        displayValue={<span className="model-name">{name || modelName}</span>}
        options={[
          { value: '', label: 'No configuration' },
          ...(lastLaunch
            ? [
                {
                  value: ':launch',
                  label: 'Launch last configuration',
                  description: lastLaunch.profile || fileName(lastLaunch.model),
                  disabled: library.launchDisabled,
                },
              ]
            : []),
          ...options,
          ...(name ? [{ value: ':update', label: `Update “${name}”`, disabled: !modified }] : []),
          { value: ':save', label: 'Save as new…' },
          { value: ':manage', label: 'Manage configurations…' },
        ]}
        onChange={choose}
      />
      {modified && <b className="setup-modified">Modified</b>}
    </div>
  );
}

export function UpdateConfiguration({ library }: { library: ConfigurationController }) {
  if (!library.modified) return null;
  return (
    <div className="configuration-update">
      <strong title={library.name ?? undefined}>{library.name}</strong>
      <button className="primary-button" disabled={library.busy} onClick={library.update}>
        <Save size={16} aria-hidden="true" />
        Update configuration
      </button>
    </div>
  );
}

function Summary({ setup, config }: { setup: Setup; config: Configuration }) {
  const text = summaries(setup, config);
  return (
    <dl className="setup-summary">
      {includedParts(setup).map((part) => (
        <div key={part}>
          <dt>{partLabels[part]}</dt>
          <dd>{text[part]}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ConfigurationsPage({ library, config }: Props) {
  const { busy, entries, name } = library;
  const selection = useListSelection(
    'configurations',
    Object.keys(entries)
      .sort((a, b) => a.localeCompare(b))
      .map((id) => ({ id, name: id, setup: entries[id] })),
    busy,
  );
  const [editing, setEditing] = useState(false);
  const [undo, setUndo] = useState<SetupChange[] | null>(null);
  const names = selection.selected.map((item) => item.name);
  function describeRemoval(target: string) {
    return target === name
      ? '“' +
          target +
          '” is active. Its selection will be cleared and temporary chat settings will revert to defaults.'
      : target;
  }
  async function apply(changes: SetupChange[]) {
    await library.batch(changes);
    setUndo(changes.map(({ name, before, after }) => ({ name, before: after, after: before })));
    setEditing(false);
    selection.exit();
  }
  function review(operation: 'Duplicate' | 'Delete' | 'Export') {
    const deleting = operation === 'Delete';
    const used = new Set(Object.keys(entries));
    const changes: SetupChange[] = [];
    const lines = selection.selected.map(({ name, setup }) => {
      if (operation === 'Duplicate') {
        let target = name;
        for (let i = 1; used.has(target); i++) {
          const suffix = i === 1 ? ' copy' : ' copy ' + i;
          target = name.slice(0, 80 - suffix.length).trimEnd() + suffix;
        }
        used.add(target);
        changes.push({ name: target, before: null, after: setup });
        return name + ' → ' + target;
      }
      if (deleting) changes.push({ name, before: setup, after: null });
      return deleting ? describeRemoval(name) : name;
    });
    if (deleting && name && names.includes(name)) lines.push('Undo restores the saved entry only.');
    if (operation === 'Export')
      lines.push(
        'The unencrypted ZIP contains individual JSON files, including any local paths and prompt text. Save it somewhere private.',
      );
    library.confirm({
      title: operation + ' ' + names.length + ' configurations?',
      text: lines.join('\n'),
      destructive: deleting,
      actionLabel: operation + ' selected',
      action: async () => {
        if (operation === 'Export') {
          if (await exportConfigurations(names)) selection.exit();
        } else await apply(changes);
      },
    });
  }
  const [expanded, setExpanded] = useState<string | null | undefined>();
  const open =
    expanded === undefined || (expanded && !Object.hasOwn(entries, expanded)) ? name : expanded;
  return (
    <>
      <div className="row-actions">
        {selection.search}
        {selection.button}
        {!selection.active && (
          <>
            <button className="primary-button" disabled={busy} onClick={library.saveNew}>
              Save as new…
            </button>
            <button disabled={busy} onClick={library.importFile}>
              Import…
            </button>
          </>
        )}
      </div>
      {undo && !selection.active && (
        <div className="row-actions" role="status">
          Configurations updated.
          <button
            onClick={() =>
              library.confirm({
                title: 'Undo configuration changes?',
                text: undo
                  .map((item) =>
                    item.after
                      ? (item.before ? 'Revert ' : 'Restore ') + item.name
                      : 'Delete copy ' + describeRemoval(item.name),
                  )
                  .join('\n'),
                destructive: undo.some((item) => !item.after),
                actionLabel: 'Undo',
                action: async () => {
                  await library.batch(undo);
                  setUndo(null);
                },
              })
            }
          >
            Undo
          </button>
        </div>
      )}
      {selection.bar(
        <>
          <button onClick={() => setEditing(!editing)}>Edit…</button>
          <button onClick={() => review('Duplicate')}>Duplicate</button>
          <button onClick={() => review('Export')}>Export…</button>
          <button
            ref={selection.remove}
            className="selection-delete"
            onClick={() => review('Delete')}
          >
            Delete
          </button>
        </>,
      )}
      {editing && !!selection.selected.length && (
        <BatchConfigurationEditor
          rows={selection.selected}
          config={config}
          library={library}
          key={JSON.stringify(selection.selected.map((row) => row.id))}
          apply={apply}
          close={() => setEditing(false)}
        />
      )}
      {!!Object.keys(entries).length && !selection.visible.length && (
        <p>No matching configurations.</p>
      )}
      {!Object.keys(entries).length && (
        <p>No configurations yet. Save a setup from here or the top bar.</p>
      )}
      <div className="setup-list collection-list" onKeyDown={selection.keyDown}>
        {selection.visible.map((item) => {
          const { name: target, setup } = item;
          return selection.active ? (
            <div key={target}>
              {selection.row(
                item,
                <small>
                  {target === name ? 'Active · ' : ''}
                  {configurationBadges(setup).join(' · ')}
                </small>,
              )}
            </div>
          ) : (
            <article
              onClickCapture={selection.modifier(target)}
              className="setup-card"
              key={target}
              aria-label={target}
            >
              <details open={target === open}>
                <summary
                  onClick={(event) => {
                    event.preventDefault();
                    setExpanded(open === target ? null : target);
                  }}
                >
                  <BookMarked size={18} aria-hidden="true" />
                  <strong>{target}</strong>
                  {target === name && <StatusChip tone="positive">Active</StatusChip>}
                  {target !== open && (
                    <span className="configuration-badges">
                      {configurationBadges(setup).map((label, i) => (
                        <small key={i}>{label}</small>
                      ))}
                    </span>
                  )}
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <ConfigurationDetails
                  target={target}
                  setup={setup}
                  config={config}
                  library={library}
                />
                <div className="row-actions configuration-actions">
                  <button
                    className="primary-button"
                    disabled={busy}
                    onClick={() => library.load(target)}
                  >
                    Load
                  </button>
                  <ActionMenu
                    label={'Options for ' + target}
                    title="Configuration options"
                    controlId={'setup-options-' + target}
                    disabled={busy}
                    items={[
                      {
                        label: 'Rename',
                        icon: <Pencil size={16} />,
                        controlId: 'setup-rename',
                        onSelect: () => library.setEditor({ kind: 'rename', name: target, setup }),
                      },
                      {
                        label: 'Duplicate',
                        icon: <Copy size={16} />,
                        controlId: 'setup-duplicate',
                        onSelect: () =>
                          library.setEditor({ kind: 'duplicate', name: target, setup }),
                      },
                      {
                        label: 'Export',
                        icon: <Download size={16} />,
                        controlId: 'setup-export',
                        onSelect: () => library.share(target),
                      },
                      {
                        label: 'Delete',
                        icon: <Trash2 size={16} />,
                        controlId: 'setup-delete',
                        destructive: true,
                        separatorBefore: true,
                        onSelect: () => library.remove(target),
                      },
                    ]}
                  />
                </div>
              </details>
            </article>
          );
        })}
      </div>
    </>
  );
}

export function ConfigurationEditor({ library, config, editor }: Props & { editor: Editor }) {
  const [value, setValue] = useState(
    editor.kind === 'new' ? '' : editor.kind === 'duplicate' ? editor.name + ' copy' : editor.name,
  );
  const [included, setIncluded] = useState<Part[]>(() =>
    parts.filter((part) => editor.kind === 'new' && (part === 'chat' || editor.settings.model)),
  );
  const text = editor.kind === 'new' ? summaries(capture(editor.settings, parts), config) : null;
  const name = value.trim();
  const valid = /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,79}$/.test(name);
  const taken = Object.hasOwn(library.entries, name);
  const title = {
    new: 'Save as new configuration',
    rename: 'Rename configuration',
    duplicate: 'Duplicate configuration',
    import: 'Import configuration',
  }[editor.kind];
  function save() {
    if (editor.kind === 'new')
      library.submit({
        kind: 'save',
        name,
        setup: capture(editor.settings, included),
        replace: false,
      });
    else if (editor.kind === 'import')
      library.submit({ kind: 'import', name, setup: editor.setup });
    else library.submit({ kind: editor.kind, name: editor.name, target: name });
  }
  return createPortal(
    <PresetDialogFocus
      close={() => {
        if (!library.busy) library.close();
      }}
    >
      <ConfirmationFrame project role="dialog" title={title} busy={library.busy}>
        <label className="setting-field">
          <span>New configuration name</span>
          <input
            data-initial-focus
            value={value}
            onChange={(event) => setValue(event.target.value)}
            readOnly={library.busy}
            maxLength={80}
          />
          {taken ? (
            <small>Choose an unused name.</small>
          ) : (
            name &&
            !valid && (
              <small>
                Start with a letter or digit. Use English letters, digits, spaces, dots, underscores
                or hyphens.
              </small>
            )
          )}
        </label>
        {editor.kind === 'new' ? (
          <fieldset className="setup-parts" disabled={library.busy}>
            <legend>Include</legend>
            {parts.map((part) => (
              <label key={part}>
                <input
                  type="checkbox"
                  aria-label={partLabels[part]}
                  checked={included.includes(part)}
                  disabled={part === 'model' && !editor.settings.model}
                  onChange={(event) =>
                    setIncluded(
                      event.target.checked
                        ? [...included, part]
                        : included.filter((item) => item !== part),
                    )
                  }
                />
                <span>
                  {partLabels[part]}
                  <small>{text?.[part]}</small>
                </span>
              </label>
            ))}
            <p className="field-help">Chat values apply only while the configuration is active.</p>
          </fieldset>
        ) : (
          <Summary setup={editor.setup} config={config} />
        )}
        {library.failure && (
          <Feedback title="Couldn’t update configurations" details={library.failure}>
            Your edits are kept. Check the details and try again.
          </Feedback>
        )}
        <div className="panel-actions">
          <button disabled={library.busy} onClick={library.close}>
            Cancel
          </button>
          <button
            className="primary-button"
            disabled={
              !valid || taken || library.busy || (editor.kind === 'new' && !included.length)
            }
            onClick={save}
          >
            {title}
          </button>
        </div>
      </ConfirmationFrame>
    </PresetDialogFocus>,
    document.body,
  );
}
