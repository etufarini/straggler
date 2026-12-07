import { useId } from 'react';

export default function ReasoningControls({
  reasoning,
  note,
  effort,
  levels,
  disabled,
  showToggle,
  effortDisabled,
  cloud,
  onReasoning,
  onEffort,
}: {
  reasoning: 'auto' | 'on' | 'off';
  note: string;
  effort: string;
  levels: string[];
  disabled: boolean;
  showToggle: boolean;
  effortDisabled: boolean;
  cloud: boolean;
  onReasoning: (value: 'on' | 'off') => void;
  onEffort: (value: string) => void;
}) {
  const id = useId();
  return (
    <>
      {showToggle && (
        <fieldset className="choice-group" disabled={disabled}>
          <legend>Reasoning</legend>
          <div className="segmented">
            {(['on', 'off'] as const).map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${id}-reasoning`}
                  value={value}
                  checked={reasoning === value}
                  onChange={() => onReasoning(value)}
                />
                <span>{value === 'on' ? 'On' : 'Off'}</span>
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
            {levels.map((value) => (
              <label key={value}>
                <input
                  type="radio"
                  name={`${id}-effort`}
                  checked={effort === value}
                  onChange={() => onEffort(value)}
                />
                <span>{value.charAt(0).toUpperCase() + value.slice(1)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="popover-note">
        {effortDisabled
          ? 'Turn reasoning on to choose an effort.'
          : !levels.length
            ? cloud
              ? 'This service does not advertise effort levels.'
              : 'This template does not advertise effort levels.'
            : effort === 'auto'
              ? cloud
                ? 'Using the service default.'
                : 'Using the template default.'
              : 'Available levels depend on the model. Applies from your next message.'}
      </p>
    </>
  );
}
