import { Search, X } from 'lucide-react';
import type { InputHTMLAttributes } from 'react';

interface FilterProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value'> {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export default function FilterInput({ value, onChange, placeholder, ...props }: FilterProps) {
  return (
    <div className="filter-input">
      <Search size={16} aria-hidden="true" />
      <input
        aria-label={placeholder}
        {...props}
        placeholder={placeholder + '…'}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear filter"
          tabIndex={-1}
          onPointerDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.currentTarget.parentElement?.querySelector('input')?.focus();
            onChange('');
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
