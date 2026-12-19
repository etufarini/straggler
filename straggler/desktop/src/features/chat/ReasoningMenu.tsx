import { Lightbulb, ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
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
  const levels = advertisedLevels.filter((level) => level !== 'none');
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
  let note = 'The model uses its default. Straggler could not determine whether reasoning is on.';
  if (available) {
    if (required) {
      state = 'on';
      label = `Always on${effortLabel}`;
      note = 'This model requires reasoning.';
    } else if (offOverride) {
      if (canToggle || (isMistral && advertisedLevels.includes('none'))) {
        state = 'off';
        label = 'Off';
        note = isMistral
          ? 'This model uses minimal reasoning in Off mode.'
          : 'The reasoning mode is turned off for this chat.';
      } else {
        label = 'Off · Unverified';
        note = 'Straggler could not verify an Off mode for this model.';
      }
    } else if (effort !== 'auto' || (canToggle && options.reasoning === 'on')) {
      state = 'on';
      label = `On${effortLabel}`;
      note = 'The reasoning mode is turned on for this chat.';
    } else if (serverDetails?.reasoningDefault !== undefined) {
      state = serverDetails.reasoningDefault ? 'on' : 'off';
      label = state === 'on' ? 'On · Default' : 'Off · Default';
      note =
        state === 'on'
          ? 'The model defaults to reasoning on.'
          : isMistral
            ? 'The model defaults to minimal reasoning in Off mode.'
            : 'The model defaults to reasoning off.';
    }
  }
  const compactLabel =
    state === 'on' ? (required ? 'Always on' : 'On') : state === 'off' ? 'Off' : 'Unknown';
  const effortSource = kind ? 'service' : 'template';
  const effortNote = effortDisabled
    ? 'Turn reasoning on to choose an effort.'
    : levels.length === 0
      ? `This ${effortSource} does not advertise effort levels.`
      : effort === 'auto'
        ? `Using the ${effortSource} default.`
        : 'Available levels depend on the model. Applies from your next message.';
  return (
    <Popover
      label="Reasoning"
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
          <p className="popover-note">{note}</p>
          {levels.length > 0 && (
            <fieldset className="choice-group" disabled={disabled || effortDisabled}>
              <legend>Reasoning effort</legend>
              <div className="segmented">
                {levels.map((level) => (
                  <label key={level}>
                    <input
                      type="radio"
                      name={`${id}-effort`}
                      checked={effort === level}
                      onChange={() => setChatOptions({ reasoning: 'on', effort: level })}
                    />
                    <span>{level.charAt(0).toUpperCase() + level.slice(1)}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <p className="popover-note">{effortNote}</p>
          {!kind && serverDetails?.reasoningBudgetSupported && (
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
          {(kind ||
            saved.reasoning !== 'auto' ||
            saved.effort !== 'auto' ||
            saved.reasoningBudget != null) && (
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => {
                setChatOptions({ reasoning: 'auto', effort: 'auto', reasoningBudget: null });
                close();
              }}
            >
              Default
            </button>
          )}
        </>
      )}
    </Popover>
  );
}

const budgets = [null, 0, 64, 128, 256, 512, 1024] as const;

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
  const custom = draft !== null || !budgets.some((budget) => budget === value);
  const text = draft ?? String(value ?? '');
  const valid = /^\d+$/.test(text) && Number(text) <= 2147483647;
  function apply() {
    if (!valid || disabled) return;
    onChange(Number(text));
    setDraft(null);
  }
  return (
    <fieldset className="choice-group" disabled={disabled}>
      <legend>Reasoning budget (tokens)</legend>
      <div className="segmented budget-options">
        {budgets.map((budget) => (
          <label key={budget ?? 'auto'}>
            <input
              type="radio"
              name={id}
              checked={!custom && value === budget}
              onChange={() => {
                setDraft(null);
                onChange(budget);
              }}
            />
            <span>{budget ?? 'Auto'}</span>
          </label>
        ))}
        <label>
          <input
            type="radio"
            name={id}
            checked={custom}
            onChange={() => setDraft(String(value ?? ''))}
          />
          <span>Custom</span>
        </label>
      </div>
      {custom && (
        <div className="budget-custom">
          <input
            aria-label="Custom reasoning budget in tokens"
            inputMode="numeric"
            aria-invalid={!valid && text !== ''}
            aria-describedby={id}
            value={text}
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
            className="text-button"
            disabled={!valid || draft === null}
            onClick={apply}
          >
            Apply
          </button>
        </div>
      )}
      <p className="popover-note" id={id}>
        {custom && !valid
          ? 'Enter a whole number from 0 to 2147483647.'
          : 'Auto uses the server default. Zero ends thinking immediately.'}
      </p>
    </fieldset>
  );
}
