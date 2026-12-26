import { Check, ChevronDown, Lightbulb, RotateCcw } from 'lucide-react';
import { useId } from 'react';
import Popover from '../../components/Popover';
import { requestReasoning, resolveChatOptions } from '../../domain/chat';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function ReasoningMenu({ controller }: { controller: WorkspaceController }) {
  const { chat, cloud, config, serverDetails, chatOptionsDisabled, setChatOptions } = controller;
  const kind = cloud.active?.kind;
  const saved = resolveChatOptions(chat.options, config?.settings, !!kind);
  return (
    <ReasoningControl
      {...{ saved, serverDetails, kind }}
      disabled={chatOptionsDisabled || !!controller.currentProject?.archived}
      update={setChatOptions}
    />
  );
}

export function ReasoningControl({
  saved,
  serverDetails,
  kind,
  disabled,
  update,
  inherited,
}: {
  saved: ReturnType<typeof resolveChatOptions>;
  serverDetails: WorkspaceController['serverDetails'];
  kind?: string;
  disabled: boolean;
  update: WorkspaceController['setChatOptions'];
  inherited?: boolean;
}) {
  const id = useId();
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
  if (!note && !canToggle && !levels.length) note = label;
  const compactLabel =
    state === 'on' ? (required ? 'Always on' : 'On') : state === 'off' ? 'Off' : 'Unknown';
  const canReset =
    inherited === undefined ? saved.reasoning !== 'auto' || saved.effort !== 'auto' : !inherited;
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
                        update({ reasoning, ...(legacyOff ? { effort: 'auto' } : {}) })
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
                        update(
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
          <div className="reasoning-footer">
            <span>
              {inherited === undefined
                ? 'Applies to the next message'
                : inherited
                  ? 'Using chat defaults'
                  : 'Only for this bot'}
            </span>
            <button
              type="button"
              className="text-button"
              disabled={disabled || !canReset}
              onClick={() => {
                update(
                  inherited === undefined
                    ? { reasoning: 'auto', effort: 'auto' }
                    : { reasoning: null, effort: null },
                );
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
