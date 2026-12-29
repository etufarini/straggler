import { useRef, useState } from 'react';
import { Pencil } from 'lucide-react';
import { errorDetail } from '../../domain/errors';
import { countLabel } from '../../domain/text';
import type { Bot } from './domain';
import { tagKey } from './network';

export function RenameGroup({
  bot,
  name,
  rename,
}: {
  bot: Bot;
  name: string;
  rename: (into: string, count: number) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(name);
  const [count, setCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const into = draft.trim().replace(/\s+/gu, ' ').replace(/[‐‑]/gu, '-');
  const taken =
    tagKey(into) !== tagKey(name) &&
    bot.rows.some((r) => r.groups.some((g) => tagKey(g) === tagKey(into)));
  const tooLong = new TextEncoder().encode(into).length > 100;
  const disabled = saving || !into || into === name || taken || tooLong;
  async function submit() {
    if (disabled) return;
    setSaving(true);
    try {
      await rename(into, count);
      dialog.current?.close();
    } catch (e) {
      setError(errorDetail(e).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <button
        aria-haspopup="dialog"
        onClick={() => {
          setDraft(name);
          setError('');
          setCount(bot.rows.filter((r) => r.groups.includes(name)).length);
          dialog.current?.showModal();
          dialog.current?.querySelector('input')?.select();
        }}
      >
        <Pencil size={15} />
        Rename group
      </button>
      <dialog
        ref={dialog}
        className="rename-group"
        aria-label="Rename group"
        onKeyDown={(e) => e.stopPropagation()}
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <h3>Rename “{name}”</h3>
          <p>
            Rename this tag for {countLabel(count, 'file')}, including filtered results, and for
            future runs on this source. Files and existing notes stay unchanged.
          </p>
          <label>
            New group name
            <input
              required
              value={draft}
              disabled={saving}
              onChange={(e) => {
                setDraft(e.target.value);
                setError('');
              }}
            />
          </label>
          {taken && (
            <p role="alert">This group already exists. Use Merge tag into… to combine groups.</p>
          )}
          {tooLong && <p role="alert">Use up to 100 UTF-8 bytes.</p>}
          {error && <p role="alert">{error}</p>}
          <div className="bot-tools">
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button className="primary-button" disabled={disabled}>
              Rename group
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
