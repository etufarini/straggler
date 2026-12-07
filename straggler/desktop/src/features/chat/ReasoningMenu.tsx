import { Lightbulb, ChevronDown } from 'lucide-react';
import Popover from '../../components/Popover';
import ReasoningControls from '../../components/ReasoningControls';
import { resolveChatOptions } from '../../domain/chat';
import type { WorkspaceController } from '../../app/useWorkspace';

export default function ReasoningMenu({ controller }: { controller: WorkspaceController }) {
  const { chat, cloud, config, serverDetails, chatOptionsDisabled, setChatOptions } = controller;
  const options = resolveChatOptions(chat.options, config?.settings, !!cloud.active);
  const available = serverDetails?.reasoningSupported === true;
  const required = serverDetails?.reasoningRequired === true;
  const canToggle =
    !required && (serverDetails?.reasoningToggleSupported ?? cloud.active?.kind === 'openrouter');
  const levels = (serverDetails?.effortLevels ?? []).filter((level) => level !== 'none');
  const legacyOff = cloud.active?.kind === 'mistral' && options.effort === 'none';
  const offOverride = options.reasoning === 'off' || legacyOff;
  const effort = !offOverride && levels.includes(options.effort) ? options.effort : 'auto';
  const effortLabel =
    effort === 'auto' ? '' : ` · ${effort.charAt(0).toUpperCase()}${effort.slice(1)}`;
  const disabled = chatOptionsDisabled || !!controller.currentProject?.archived;

  let state: 'on' | 'off' | 'auto' = 'auto';
  let label =
    !cloud.active && serverDetails?.reasoningSupported === false
      ? 'Unavailable'
      : 'Default · Status unknown';
  let note = 'The model uses its default. Straggler could not determine whether reasoning is on.';
  if (available) {
    if (required) {
      state = 'on';
      label = `Always on${effortLabel}`;
      note = 'This model requires reasoning.';
    } else if (offOverride) {
      if (canToggle) {
        state = 'off';
        label = 'Off';
        note =
          cloud.active?.kind === 'mistral'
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
          : cloud.active?.kind === 'mistral'
            ? 'The model defaults to minimal reasoning in Off mode.'
            : 'The model defaults to reasoning off.';
    }
  }
  const compactLabel =
    state === 'on' ? (required ? 'Always on' : 'On') : state === 'off' ? 'Off' : 'Unknown';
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
      {() => (
        <>
          <ReasoningControls
            disabled={disabled}
            reasoning={state}
            note={note}
            effort={effort}
            levels={levels}
            cloud={!!cloud.active}
            showToggle={canToggle}
            effortDisabled={canToggle && offOverride}
            onReasoning={(reasoning) =>
              setChatOptions({
                reasoning,
                ...(legacyOff ? { effort: 'auto' } : {}),
              })
            }
            onEffort={(effort) => setChatOptions({ reasoning: 'on', effort })}
          />
          {(cloud.active || options.reasoning !== 'auto' || options.effort !== 'auto') && (
            <button
              className="text-button"
              disabled={disabled}
              onClick={() => setChatOptions({ reasoning: 'auto', effort: 'auto' })}
            >
              Default
            </button>
          )}
        </>
      )}
    </Popover>
  );
}
