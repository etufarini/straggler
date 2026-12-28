import { useId, useState } from 'react';
import Select from './Select';

const choices = [
  { value: 'full', label: 'Full history' },
  { value: 'auto', label: 'Auto' },
  ...['2', '6', '10', '20'].map((value) => ({ value, label: `Last ${value} messages` })),
  { value: 'custom', label: 'Custom…' },
  { value: '0', label: 'Current message only' },
];

function validCount(count: string) {
  return /^(0|[1-9]\d{0,9})$/.test(count) && Number(count) <= 4294967295;
}

export default function HistorySelect({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const [custom, setCustom] = useState<string | null>(null);
  const editing = custom !== null || (!!value && !choices.some((option) => option.value === value));
  const count = custom ?? value;
  const valid = validCount(count);
  return (
    <div className="setting-field">
      <label htmlFor={id}>{label}</label>
      <Select
        id={id}
        aria-label={label}
        disabled={disabled}
        options={choices}
        value={editing ? 'custom' : value}
        displayValue={value || editing ? undefined : 'Choose…'}
        onChange={(next) => {
          if (next === 'custom') {
            setCustom(/^\d+$/.test(value) ? value : '');
            return;
          }
          setCustom(null);
          onChange(next);
        }}
      />
      {editing && (
        <label>
          Maximum previous messages
          <input
            type="text"
            inputMode="numeric"
            disabled={disabled}
            value={count}
            aria-invalid={!valid}
            onChange={(event) => {
              const next = event.target.value;
              setCustom(next);
              if (validCount(next)) onChange(next);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            onBlur={() => {
              if (valid) setCustom(null);
            }}
          />
        </label>
      )}
      {editing && !valid && (
        <small role="alert">Enter a valid message count. The previous setting still applies.</small>
      )}
    </div>
  );
}
