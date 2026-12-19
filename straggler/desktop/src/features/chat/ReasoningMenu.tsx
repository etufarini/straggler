import { Check, ChevronDown, Lightbulb, RotateCcw } from 'lucide-react';
import { useId, useState } from 'react';
import Select from '../../components/Select';
import Popover from '../../components/Popover';
import { requestReasoning, resolveChatOptions } from '../../domain/chat';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function ReasoningMenu({ controller }: { controller: WorkspaceController }) {
  const id = useId();
  const { chat, cloud, config, serverDetails, chatOptionsDisabled, setChatOptions } = controller;
  const kind = cloud.active?.kind;
  const saved = resolveChatOptions(chat.options, config?.settings, !!kind);
  const options = requestReasoning(saved, serverDetails, !!kind);
  const available = serverDetails?.reasoningSupported === true;
  const required = serverDetails?.reasoningRequired === true;
  const canToggle = !required && (serverDetails?.reasoningToggleSupported ?? kind === 'openrouter');
  const advertisedLevels = serverDetails?.effortLevels ?? [];
  const levels = advertisedLevels.filter((level) => level !== 'none' && level !== 'auto');
  const isMistral = kind === 'mistral';
  const legacyOff = isMistral && options.effort === 'none';
  const offOverride = options.reasoning === 'off' || legacyOff;
  const effortDisabled = canToggle && offOverride;
  const effort = !offOverride && levels.includes(options.effort) ? options.effort : 'auto';
  const effortLabel =
    effort === 'auto' ? '' : ` · ${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;
  const disabled = chatOptionsDisabled || !!controller.currentProject?.archived;

  let state: 'on' | 'off' | 'auto' = 'auto';
  let label =
    !kind && serverDetails?.reasoningSupported === false
      ? 'Unavailable'
      : 'Default · Status unknown';
  let note = '';
  if (available) {
    if (required) {
      state = 'on';
      label = `Always on${effortLabel}`;
      note = 'This model requires reasoning.';
    } else if (offOverride) {
      if (canToggle || (isMistral && advertisedLevels.includes('none'))) {
        state = 'off';
        label = 'Off';
        if (isMistral) note = 'This model uses minimal reasoning in Off mode.';
      } else {
        label = 'Off · Unverified';
        note = 'Straggler could not verify an Off mode for this model.';
      }
    } else if (effort !== 'auto' || (canToggle && options.reasoning === 'on')) {
      state = 'on';
      label = `On${effortLabel}`;
    } else if (serverDetails?.reasoningDefault !== undefined) {
      state = serverDetails.reasoningDefault ? 'on' : 'off';
      label = state === 'on' ? 'On · Default' : 'Off · Default';
      if (isMistral && state === 'off')
        note = 'The model defaults to minimal reasoning in Off mode.';
    }
  }
  const hasBudget = !kind && serverDetails?.reasoningBudgetSupported;
  if (!note && !canToggle && !levels.length && !hasBudget) note = label;
  const compactLabel =
    state === 'on' ? (required ? 'Always on' : 'On') : state === 'off' ? 'Off' : 'Unknown';
  const canReset =
    saved.reasoning !== 'auto' || saved.effort !== 'auto' || saved.reasoningBudget != null;
  return (
    <Popover
      label="Reasoning"
      heading={
        <>
          <Lightbulb size={17} aria-hidden="true" />
          Reasoning
        </>
      }
      valueLabel={label}
      pressed={state === 'on'}
      className="reasoning-menu"
      disabled={disabled || !available}
      trigger={
        <>
          <Lightbulb size={14} />
          <span className="reasoning-label">Reasoning</span>
          <span className="chip-value">{label}</span>
          <span className="reasoning-compact-state" aria-hidden="true">
            {label === 'Unavailable' ? 'Unavailable' : compactLabel}
          </span>
          <ChevronDown size={12} />
        </>
      }
    >
      {(close) => (
        <>
          {canToggle && (
            <fieldset className="choice-group" disabled={disabled}>
              <legend>Reasoning</legend>
              <div className="segmented">
                {(['on', 'off'] as const).map((reasoning) => (
                  <label key={reasoning}>
                    <input
                      type="radio"
                      name={`${id}-reasoning`}
                      value={reasoning}
                      checked={state === reasoning}
                      onChange={() =>
                        setChatOptions({ reasoning, ...(legacyOff ? { effort: 'auto' } : {}) })
                      }
                    />
                    <span>{reasoning === 'on' ? 'On' : 'Off'}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {note && <p className="popover-note">{note}</p>}
          {levels.length > 0 && (
            <fieldset className="choice-group" disabled={disabled || effortDisabled}>
              <legend>Effort</legend>
              <div className="segmented">
                {['auto', ...levels].map((level) => (
                  <label key={level}>
                    <input
                      type="radio"
                      name={`${id}-effort`}
                      checked={effort === level}
                      onChange={() =>
                        setChatOptions(
                          level === 'auto'
                            ? { effort: 'auto' }
                            : { reasoning: 'on', effort: level },
                        )
                      }
                    />
                    <span>
                      {effort === level && <Check size={13} aria-hidden="true" />}
                      {level.charAt(0).toUpperCase() + level.slice(1)}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {hasBudget && (
            <ReasoningBudget
              key={chat.id}
              value={saved.reasoningBudget ?? null}
              disabled={disabled || effortDisabled}
              onChange={(reasoningBudget) =>
                setChatOptions(
                  reasoningBudget === null
                    ? { reasoningBudget }
                    : { reasoning: 'on', reasoningBudget },
                )
              }
            />
          )}
          <div className="reasoning-footer">
            <span>Applies to the next message</span>
            <button
              type="button"
              className="text-button"
              disabled={disabled || !canReset}
              onClick={() => {
                setChatOptions({ reasoning: 'auto', effort: 'auto', reasoningBudget: null });
                close();
              }}
            >
              <RotateCcw size={14} aria-hidden="true" /> Reset
            </button>
          </div>
        </>
      )}
    </Popover>
  );
}

const budgets = [0, 64, 128, 256, 512, 1024];

function ReasoningBudget({
  value,
  disabled,
  onChange,
}: {
  value: number | null;
  disabled: boolean;
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const counts =
    value !== null && !budgets.includes(value)
      ? [...budgets, value].sort((a, b) => a - b)
      : budgets;
  const valid = draft !== null && /^\d+$/.test(draft) && Number(draft) <= 2147483647;
  function apply() {
    if (!valid || disabled) return;
    onChange(Number(draft));
    setDraft(null);
    document.getElementById(id)?.focus();
  }
  return (
    <>
      <div className="reasoning-budget">
        <label htmlFor={id}>Token budget</label>
        <Select
          id={id}
          disabled={disabled}
          value={draft !== null ? 'custom' : String(value ?? 'auto')}
          options={[
            { value: 'auto', label: 'Auto' },
            ...counts.map((count) => ({
              value: count,
              label: count + (count === 1 ? ' token' : ' tokens'),
            })),
            { value: 'custom', label: 'Custom…' },
          ]}
          onChange={(choice) => {
            if (choice === 'custom') {
              setDraft(String(value ?? ''));
              return;
            }
            setDraft(null);
            onChange(choice === 'auto' ? null : Number(choice));
          }}
        />
      </div>
      {draft !== null ? (
        <>
          <div className="budget-custom">
            <input
              autoFocus
              disabled={disabled}
              aria-label="Custom reasoning budget in tokens"
              inputMode="numeric"
              aria-invalid={!valid && draft !== ''}
              aria-describedby={!valid ? id + '-hint' : undefined}
              value={draft}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  apply();
                }
              }}
            />
            <button
              type="button"
              className="primary-button"
              disabled={disabled || !valid}
              onClick={apply}
            >
              Apply
            </button>
          </div>
          {!valid && (
            <p className="popover-note" id={id + '-hint'}>
              Enter a whole number from 0 to 2147483647.
            </p>
          )}
        </>
      ) : (
        !disabled &&
        (value === 0 || value === null) && (
          <p className="popover-note">
            {value === 0 ? 'Thinking ends immediately.' : 'Uses the server’s token budget.'}
          </p>
        )
      )}
    </>
  );
}
