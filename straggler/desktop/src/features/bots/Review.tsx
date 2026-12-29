import Select from '../../components/Select';
import { useId, useState, useLayoutEffect, useRef } from 'react';
import { Pencil, Check, X } from 'lucide-react';
import {
  resultFields,
  type Bot,
  type ReviewChange,
  type ReviewStatus,
  type ReviewText,
  type Row,
} from './domain';
import { tagKey } from './network';

export type SaveReview = (rows: Row[], change: ReviewChange, saved?: () => void) => void;

function Snapshot({ title, text }: { title: string; text: ReviewText }) {
  return (
    <details className="review-snapshot">
      <summary>{title}</summary>
      <small>{text.status}</small>
      {text.reason && <p>{text.reason}</p>}
      <p>{text.answer}</p>
      {Object.entries(text.values).map(([field, value]) => (
        <p key={field}>
          {field} · {value}
        </p>
      ))}
      <small>{text.groups.join(' · ')}</small>
    </details>
  );
}

export function TagInput({
  options,
  label,
  value,
  set,
}: {
  options: string[];
  label: string;
  value: string;
  set: (v: string) => void;
}) {
  const id = useId();
  return (
    <>
      <input
        aria-label={label}
        list={id}
        placeholder={label}
        value={value}
        maxLength={100}
        onChange={(e) => set(e.target.value)}
      />
      <datalist id={id}>
        {options.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
    </>
  );
}

function edit(text: ReviewText) {
  return {
    answer: text.answer,
    values: text.values,
    groups: text.groups,
    status: (text.status === 'Excluded' ? 'Excluded' : 'Reviewed') as ReviewStatus,
  };
}

export function Review({
  startEditing,
  setEditing,
  bot,
  row,
  save,
  options,
}: {
  startEditing: boolean;
  setEditing: (editing: boolean) => void;
  bot: Bot;
  row: Row;
  save?: SaveReview;
  options: string[];
}) {
  const [draft, setDraft] = useState<ReturnType<typeof edit> | undefined>(() =>
    startEditing && bot.kind !== 'privacy' ? edit(row) : undefined,
  );
  function close() {
    setEditing(false);
  }
  const [tag, setTag] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const editing = !!draft && !!save;
  useLayoutEffect(() => {
    if (editing) {
      form.current?.scrollIntoView({ block: 'nearest' });
      form.current?.querySelector('textarea')?.focus({ preventScroll: true });
    }
  }, [editing]);
  const privacy = bot.kind === 'privacy';
  const fields = [
    ...new Set([
      ...resultFields(bot.kind),
      ...Object.keys(row.values),
      ...Object.keys(draft?.values ?? {}),
    ]),
  ];
  const snapshots = (
    <>
      {row.previous && <Snapshot title="Previous review" text={row.previous} />}
      {row.original && <Snapshot title="Original model result" text={row.original} />}
    </>
  );
  if (!save || row.failure || row.status === 'Skipped') return snapshots;
  function change(status: ReviewStatus) {
    save?.([row], { type: 'status', status });
  }
  if (!draft)
    return (
      <>
        <div className="review-controls">
          {row.status !== 'Reviewed' && row.status !== 'Excluded' && (
            <button className="primary-button" onClick={() => change('Reviewed')}>
              <Check size={14} />
              Mark as reviewed
            </button>
          )}
          {!privacy && (
            <button onClick={() => setEditing(true)}>
              <Pencil size={14} />
              Edit result
            </button>
          )}
          {row.status === 'Excluded' ? (
            <button onClick={() => change('Needs review')}>Reinclude</button>
          ) : (
            <>
              {row.status === 'Reviewed' && (
                <button onClick={() => change('Needs review')}>Reopen review</button>
              )}
              <button onClick={() => change('Excluded')}>Exclude</button>
            </>
          )}
        </div>
        {snapshots}
        {row.original && (
          <button className="text-button" onClick={() => save([row], { type: 'reset' })}>
            Restore original
          </button>
        )}
      </>
    );
  const pending = tag.trim();
  const groups =
    pending && !draft.groups.some((g) => tagKey(g) === tagKey(pending))
      ? [...draft.groups, pending]
      : draft.groups;
  function add() {
    setDraft({ ...draft!, groups });
    setTag('');
  }
  return (
    <form
      ref={form}
      className="review-form"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        save([row], { type: 'edit', ...draft, groups }, close);
      }}
    >
      <div className="review-fields">
        <label>
          Status
          <Select
            aria-label="Status"
            value={draft.status}
            options={['Reviewed', 'Needs review', 'Excluded'].map((status) => ({
              value: status,
              label: status,
            }))}
            onChange={(status) => setDraft({ ...draft, status: status as ReviewStatus })}
          />
        </label>
        <label>
          Result
          <textarea
            rows={4}
            value={draft.answer}
            onChange={(e) => setDraft({ ...draft, answer: e.target.value })}
          />
        </label>
        <strong>Tags</strong>
        <div className="bot-tags">
          {draft.groups.map((group, index) => (
            <div className="review-tag" key={index}>
              <input
                aria-label={'Rename tag ' + (index + 1)}
                required
                maxLength={100}
                value={group}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    groups: draft.groups.map((name, i) => (i === index ? e.target.value : name)),
                  })
                }
              />
              <button
                type="button"
                aria-label={'Remove tag ' + group}
                onClick={() =>
                  setDraft({ ...draft, groups: draft.groups.filter((_, i) => i !== index) })
                }
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
        <div
          className="review-add"
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        >
          <TagInput options={options} label="Add tag" value={tag} set={setTag} />
          <button type="button" disabled={!pending} onClick={add}>
            Add
          </button>
        </div>
        {fields.map((k) => (
          <label key={k}>
            {k}
            <input
              value={draft.values[k] ?? ''}
              onChange={(e) =>
                setDraft({ ...draft, values: { ...draft.values, [k]: e.target.value } })
              }
            />
          </label>
        ))}
        {snapshots}
        {row.previous && (
          <button
            type="button"
            onClick={() => {
              setTag('');
              setDraft(edit(row.previous!));
            }}
          >
            Use previous review
          </button>
        )}
        {row.quote && (
          <details className="review-snapshot">
            <summary>Original passage</summary>
            <blockquote>{row.quote}</blockquote>
            <small>{row.location}</small>
          </details>
        )}
      </div>
      <div className="review-controls">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button type="submit" className="primary-button">
          Save changes
        </button>
      </div>
    </form>
  );
}
