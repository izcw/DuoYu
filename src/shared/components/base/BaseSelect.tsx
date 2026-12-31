import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import './BaseSelect.css';

type Props = {
  value: string;
  label: string;
  options: readonly { value: string; label: string }[];
  disabled?: boolean;
  onValueChange: (value: string) => void;
};

export default function BaseSelect({
  value,
  label,
  options,
  disabled,
  onValueChange,
}: Props) {
  const root = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false),
    [active, setActive] = useState(0);
  const listId = useId();
  const selected = options.findIndex((option) => option.value === value);
  function show() {
    if (disabled || !options.length) return;
    setActive(Math.max(0, selected));
    setOpen(true);
  }
  function choose(index: number) {
    const option = options[index];
    if (disabled || !option) return;
    setOpen(false);
    trigger.current?.focus();
    onValueChange(option.value);
  }
  function key(e: KeyboardEvent) {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
      e.preventDefault();
      if (!open) return show();
      setActive(
        e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? options.length - 1
            : (active + (e.key === 'ArrowDown' ? 1 : -1) + options.length) %
              options.length,
      );
    } else if ((e.key === 'Enter' || e.key === ' ') && open) {
      e.preventDefault();
      choose(active);
    }
  }
  useEffect(() => {
    if (!open) return;
    if (disabled) {
      setOpen(false);
      return;
    }
    const controller = new AbortController();
    const outside = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    for (const name of ['pointerdown', 'focusin'])
      document.addEventListener(name, outside, {
        capture: true,
        signal: controller.signal,
      });
    return () => controller.abort();
  }, [open, disabled]);
  return (
    <div className="base-select" ref={root} onKeyDown={key}>
      <button
        className={open ? 'select-trigger expanded' : 'select-trigger'}
        type="button"
        role="combobox"
        ref={trigger}
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-haspopup="listbox"
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
      >
        <span>{options[selected]?.label || '请选择'}</span>
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {open && (
        <div
          className="select-options"
          id={listId}
          role="listbox"
          aria-label={label}
        >
          {options.map((option, index) => (
            <div
              id={`${listId}-${index}`}
              key={option.value}
              role="option"
              aria-selected={value === option.value}
              className={active === index ? 'active' : undefined}
              onPointerEnter={() => setActive(index)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(index)}
            >
              <span>{option.label}</span>
              {value === option.value && (
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d="m3 8 3 3 7-7" />
                </svg>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
