import { useEffect, useId, useRef, useState } from 'react';
import type { ButtonHTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import FilterInput from './FilterInput';
import { textFilter } from '../domain/filter';
import { Check, ChevronDown } from 'lucide-react';

interface SelectOption {
  value: string | number;
  label: string;
  description?: string;
  disabled?: boolean;
}

interface SelectProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'value' | 'onChange' | 'children' | 'onClick' | 'onKeyDown'
> {
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  allowReselect?: boolean;
  searchPlaceholder?: string;
  displayValue?: ReactNode;
  iconOnly?: boolean;
  alwaysSearch?: boolean;
}

interface Position {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
  upward: boolean;
}

export default function Select({
  value,
  options: allOptions,
  searchPlaceholder,
  displayValue,
  iconOnly = false,
  alwaysSearch = false,
  onChange,
  allowReselect = false,
  ...props
}: SelectProps) {
  const generatedId = useId();
  const id = props.id ?? generatedId;
  const listId = `${id}-list`;
  const button = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const searchable =
    searchPlaceholder &&
    (alwaysSearch ||
      allOptions.filter((option) => option.value !== '' && !option.disabled).length >= 8);
  const hasEnabledOptions = allOptions.some((option) => !option.disabled);
  const matches = searchable && query.trim() ? textFilter(query) : null;
  const options = matches
    ? allOptions.filter(
        ({ value, label, description = '' }) => value !== '' && matches(description + label),
      )
    : allOptions;
  const list = useRef<HTMLUListElement>(null);
  const [position, setPosition] = useState<Position | null>(null);
  const [active, setActive] = useState(-1);
  const typed = useRef({ text: '', time: 0 });
  const selected = allOptions.findIndex((option) => String(option.value) === value);
  const enabled = options
    .map((option, index) => (option.disabled ? -1 : index))
    .filter((i) => i >= 0);
  const first = enabled[0] ?? -1;
  const last = enabled.at(-1) ?? -1;
  const highlighted = enabled.includes(active) ? active : first;
  const open = position !== null;

  function nearest(index: number, direction: number) {
    for (let i = index; i >= 0 && i < options.length; i += direction) {
      if (!options[i].disabled) return i;
    }
    return direction > 0 ? last : first;
  }

  function show(index = selected) {
    const trigger = button.current;
    if (!trigger || trigger.matches(':disabled, [aria-disabled="true"]') || !enabled.length) return;
    // WebKit on macOS does not focus buttons when their label is clicked.
    // Searchable lists transfer focus to their editable combobox on opening.
    trigger.focus({ preventScroll: true });
    const bounds = trigger.getBoundingClientRect();
    const needed = Math.min(
      288,
      12 +
        (searchable ? 50 : 0) +
        options.reduce((height, option) => height + (option.description ? 54 : 38), 0),
    );
    // A scrolled label can focus a trigger just outside the viewport in WebKit.
    // Clamp both popup anchors before calculating the available list height.
    const viewportBottom = window.innerHeight - 8;
    const belowTop = Math.max(8, Math.min(bounds.bottom + 6, viewportBottom));
    const aboveBottom = Math.max(8, Math.min(bounds.top - 6, viewportBottom));
    const below = Math.max(0, viewportBottom - belowTop);
    const above = Math.max(0, aboveBottom - 8);
    const upward = below < needed && above > below;
    const maxHeight = Math.max(0, Math.min(needed, upward ? above : below));
    const width = Math.min(Math.max(bounds.width, 220), window.innerWidth - 16);
    setActive(enabled.includes(index) ? index : first);
    setPosition({
      left: Math.max(8, Math.min(bounds.left, window.innerWidth - width - 8)),
      top: upward ? aboveBottom : belowTop,
      width,
      maxHeight,
      upward,
    });
  }

  function filter(text: string) {
    setQuery(text);
    setActive(text.trim() ? -1 : selected);
  }

  function hide() {
    setQuery('');
    typed.current = { text: '', time: 0 };
    setPosition(null);
  }

  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    if (allowReselect || String(option.value) !== value) onChange(String(option.value));
    if (searchable) button.current?.focus({ preventScroll: true });
    hide();
  }

  function typeahead(character: string) {
    const now = Date.now();
    const text =
      (now - typed.current.time < 600 ? typed.current.text : '') + character.toLocaleLowerCase();
    typed.current = { text, time: now };
    const repeated = [...text].every((letter) => letter === text[0]);
    const query = repeated ? text[0] : text;
    const start = open ? highlighted : selected;
    for (let offset = repeated ? 1 : 0; offset < options.length + (repeated ? 1 : 0); offset++) {
      const index = (Math.max(start, 0) + offset) % options.length;
      if (!options[index].disabled && options[index].label.toLocaleLowerCase().startsWith(query)) {
        if (open) setActive(index);
        else show(index);
        return;
      }
    }
  }

  function keydown(event: KeyboardEvent<HTMLButtonElement | HTMLInputElement>) {
    if (
      event.nativeEvent.isComposing ||
      props['aria-disabled'] === true ||
      props['aria-disabled'] === 'true'
    )
      return;
    const { key, altKey } = event;
    const editing = event.currentTarget instanceof HTMLInputElement;
    if (key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      if (editing) button.current?.focus({ preventScroll: true });
      hide();
      return;
    }
    if (key === 'Tab') {
      // Leaving a filter must not load a highlighted profile or insert a preset.
      if (editing) {
        button.current?.focus({ preventScroll: true });
        hide();
      } else if (open) choose(highlighted);
      return;
    }
    if (key === 'Enter' || (!editing && key === ' ')) {
      event.preventDefault();
      if (open) choose(highlighted);
      else show();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(key)) {
      event.preventDefault();
      if (altKey && key === 'ArrowUp' && open) choose(highlighted);
      else if (!open) show(key === 'ArrowUp' ? nearest(selected - 1, -1) : selected);
      else if (!altKey) {
        const direction = key.endsWith('Up') ? -1 : 1;
        const distance = key.startsWith('Page') ? 10 : 1;
        const target = Math.max(
          0,
          Math.min(options.length - 1, highlighted + direction * distance),
        );
        setActive(nearest(target, direction));
      }
      return;
    }
    // Leave cursor movement, spaces and editing shortcuts to the input.
    if (editing) return;
    if (key === 'Home' || key === 'End') {
      event.preventDefault();
      const index = key === 'Home' ? first : last;
      if (open) setActive(index);
      else show(index);
      return;
    }
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !altKey) {
      event.preventDefault();
      if (searchable) {
        show();
        filter(key);
      } else typeahead(key);
    }
  }

  useEffect(() => {
    if (!open) return;
    if (button.current?.matches(':disabled, [aria-disabled="true"]') || !hasEnabledOptions) {
      hide();
      return;
    }
    function outside(event: PointerEvent) {
      if (
        !button.current?.contains(event.target as Node) &&
        !popup.current?.contains(event.target as Node)
      ) {
        hide();
      }
    }
    function wheel(event: WheelEvent) {
      if (!popup.current?.contains(event.target as Node)) hide();
    }
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', hide);
    window.addEventListener('wheel', wheel, { passive: true });
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', hide);
      window.removeEventListener('wheel', wheel);
    };
  }, [open, props.disabled, props['aria-disabled'], hasEnabledOptions]);

  useEffect(() => {
    const popup = list.current;
    const option = popup?.children[highlighted] as HTMLElement | undefined;
    if (!open || !popup || !option) return;
    // Scroll only the list: scrollIntoView can move its surrounding native webview.
    const top = option.offsetTop;
    const bottom = top + option.offsetHeight;
    if (top < popup.scrollTop) popup.scrollTop = top - 5;
    else if (bottom > popup.scrollTop + popup.clientHeight)
      popup.scrollTop = bottom - popup.clientHeight + 5;
  }, [open, highlighted, query]);

  return (
    <span className="ss">
      <button
        {...props}
        ref={button}
        id={id}
        type="button"
        role={open && searchable ? 'button' : 'combobox'}
        className={`ss-button ${props.className ?? ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open && !searchable && highlighted >= 0 ? `${id}-option-${highlighted}` : undefined
        }
        onPointerDown={(event) => {
          if (open && searchable) event.preventDefault();
        }}
        onClick={() => (open ? hide() : show())}
        onKeyDown={keydown}
        onBlur={(event) => {
          if (event.relatedTarget?.id === `${id}-filter`) return;
          hide();
          props.onBlur?.(event);
        }}
      >
        <span className="ss-value">{displayValue ?? allOptions[selected]?.label ?? ''}</span>
        {!iconOnly && <ChevronDown className="ss-chev" aria-hidden="true" />}
      </button>
      {position &&
        createPortal(
          <div
            ref={popup}
            className={`ss-list${position.upward ? ' is-up' : ''}`}
            style={{
              left: position.left,
              top: position.top,
              width: position.width,
              maxHeight: position.maxHeight,
            }}
          >
            {searchable && (
              <FilterInput
                id={`${id}-filter`}
                autoFocus
                role="combobox"
                aria-label={props['aria-label'] ?? searchPlaceholder}
                aria-expanded="true"
                aria-autocomplete="list"
                aria-controls={listId}
                aria-activedescendant={highlighted >= 0 ? `${id}-option-${highlighted}` : undefined}
                placeholder={searchPlaceholder}
                value={query}
                onChange={filter}
                onKeyDown={keydown}
                onBlur={hide}
              />
            )}
            {options.length === 0 && (
              <div className="ss-empty" role="status">
                No matches found
              </div>
            )}
            <ul
              ref={list}
              id={listId}
              role="listbox"
              aria-label={props['aria-label']}
              aria-labelledby={props['aria-label'] ? undefined : id}
              onPointerDown={(event) => event.preventDefault()}
            >
              {options.map((option, index) => (
                <li
                  key={String(option.value)}
                  id={`${id}-option-${index}`}
                  role="option"
                  data-value={String(option.value)}
                  aria-selected={String(option.value) === value}
                  aria-label={option.description ? option.label : undefined}
                  aria-disabled={option.disabled || undefined}
                  aria-describedby={option.description ? `${id}-description-${index}` : undefined}
                  className={`ss-option${index === highlighted ? ' is-active' : ''}`}
                  onPointerMove={(event) => {
                    // Scrolling to a keyboard choice can move a row under a stationary pointer.
                    if (!option.disabled && (event.movementX || event.movementY)) setActive(index);
                  }}
                  onClick={() => choose(index)}
                >
                  <span>{option.label}</span>
                  {option.description && (
                    <small id={`${id}-description-${index}`}>{option.description}</small>
                  )}
                  <Check className="ss-check" aria-hidden="true" />
                </li>
              ))}
            </ul>
          </div>,
          button.current?.closest('[role="dialog"], [role="alertdialog"]') ?? document.body,
        )}
    </span>
  );
}
