import { useState } from 'react';
import { systemPromptError, type SystemPromptPreset } from '../../domain/systemPrompts';
import type { Confirmation } from '../../domain/types';

export default function ReplacePrompts({
  presets,
  selectedIds,
  entries,
  confirm,
  apply,
  close,
}: {
  presets: SystemPromptPreset[];
  selectedIds: Set<string>;
  entries: Record<string, import('../settings/configurations').Setup>;
  confirm: (value: Confirmation) => void;
  apply: (next: SystemPromptPreset[]) => Promise<void>;
  close: () => void;
}) {
  const [find, setFind] = useState('');
  const [replacement, setReplacement] = useState('');
  const changed = new Map<string, string>();
  let error = '';
  for (const item of presets) {
    if (!selectedIds.has(item.id) || !find || find === replacement || !item.prompt.includes(find))
      continue;
    // Bound expansion before building the result. A repeated single character can match 65,536 times.
    const parts = item.prompt.split(find);
    if ((parts.length - 1) * replacement.length > 65536) {
      error = 'Replacement exceeds the prompt size limit.';
      break;
    }
    const result = parts.join(replacement);
    error = systemPromptError(result) ?? '';
    if (error) break;
    changed.set(item.id, result);
  }
  function review() {
    const links = Object.entries(entries)
      .filter(([, setup]) => setup.promptId && changed.has(setup.promptId))
      .map(([name]) => name);
    const next = presets.map((item) =>
      changed.has(item.id)
        ? {
            ...item,
            prompt: changed.get(item.id)!,
            updatedAt: Math.max(Date.now(), item.createdAt),
          }
        : item,
    );
    confirm({
      title: 'Update ' + changed.size + ' presets?',
      text: [
        ...presets.filter((item) => changed.has(item.id)).map((item) => item.name),
        ...links.map((name) => 'Linked configuration: ' + name),
        'Linked configurations will use the revised text. Existing copies stay unchanged.',
      ].join('\n'),
      actionLabel: 'Replace text',
      destructive: true,
      action: () => apply(next),
    });
  }
  return (
    <section className="batch-editor" aria-label="Replace prompt text">
      <h3>Replace text in {selectedIds.size} presets</h3>
      <p className="field-help">
        Match literal text, including case. Leave replacement empty to remove matches.
      </p>
      <label>
        Find
        <textarea value={find} onChange={(event) => setFind(event.target.value)} />
      </label>
      <label>
        Replace with
        <textarea value={replacement} onChange={(event) => setReplacement(event.target.value)} />
      </label>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <p role="status">
            {changed.size} of {selectedIds.size} presets will change
          </p>
          {presets
            .filter((item) => changed.has(item.id))
            .map((item) => (
              <details key={item.id}>
                <summary>{item.name}</summary>
                <strong>Before</strong>
                <pre>{item.prompt}</pre>
                <strong>After</strong>
                <pre>{changed.get(item.id)}</pre>
              </details>
            ))}
        </>
      )}
      <div className="row-actions">
        <button onClick={close}>Close editor</button>
        <button className="primary-button" disabled={!changed.size || !!error} onClick={review}>
          Review changes
        </button>
      </div>
    </section>
  );
}
