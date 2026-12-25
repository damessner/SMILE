import type React from 'react';
import { useCallback, useRef } from 'react';
import { Search, X } from 'lucide-react';
import { focusSafeTarget } from './useFocusHandoff';

export interface SearchInputProps
  extends Omit<
    React.InputHTMLAttributes<HTMLInputElement>,
    'type' | 'value' | 'onChange' | 'className'
  > {
  value: string;
  onChange: (value: string) => void;
  /** Accessible name for the conditional clear button (default: 'Suche leeren'). */
  clearLabel?: string;
  /** Optional custom handler invoked when clearing; defaults to `onChange('')`. */
  onClear?: () => void;
  /** Optional trailing hint rendered when `value` is empty (e.g. a `⌘K` badge). */
  trailingHint?: React.ReactNode;
  /** Classes for the outer wrapper `<div>`. */
  className?: string;
  /** Classes for the `<input>` element. */
  inputClassName?: string;
  /** Classes for the leading decorative `<Search>` icon. */
  iconClassName?: string;
  /** Classes for the conditional clear `<button>`. */
  clearButtonClassName?: string;
  /** Classes for the clear button `<X>` icon. */
  clearIconClassName?: string;
  /** Ref forwarded to the underlying `<input>` element. */
  ref?: React.Ref<HTMLInputElement>;
}

const DEFAULT_ICON_CLASS =
  'w-3.5 h-3.5 text-on-surface-variant absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none';
const DEFAULT_INPUT_CLASS =
  'field focus-ring h-9 pl-8 pr-7 rounded-xl bg-surface-lowest text-xs text-on-surface placeholder:text-on-surface-muted w-full transition';
const DEFAULT_CLEAR_BUTTON_CLASS =
  'focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-on-surface-variant hover:text-on-surface';
const DEFAULT_CLEAR_ICON_CLASS = 'w-3.5 h-3.5';

/**
 * Controlled search input primitive with a decorative search icon, optional
 * trailing hint slot, and a conditional clear button that returns keyboard
 * focus to the `<input>` before unmounting (WCAG 2.2 SC 2.4.3).
 */
export function SearchInput({
  value,
  onChange,
  clearLabel = 'Suche leeren',
  onClear,
  trailingHint,
  className = 'relative',
  inputClassName = DEFAULT_INPUT_CLASS,
  iconClassName = DEFAULT_ICON_CLASS,
  clearButtonClassName = DEFAULT_CLEAR_BUTTON_CLASS,
  clearIconClassName = DEFAULT_CLEAR_ICON_CLASS,
  'aria-label': ariaLabel,
  ref,
  ...rest
}: SearchInputProps) {
  const internalRef = useRef<HTMLInputElement | null>(null);

  const setInputRef = useCallback(
    (node: HTMLInputElement | null) => {
      internalRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  const handleClear = () => {
    if (onClear) {
      onClear();
    } else {
      onChange('');
    }
    focusSafeTarget(internalRef.current);
  };

  return (
    <div className={className}>
      <Search className={iconClassName} aria-hidden="true" />
      <input
        ref={setInputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={ariaLabel}
        className={inputClassName}
        {...rest}
      />
      {value ? (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={handleClear}
          className={clearButtonClassName}
        >
          <X className={clearIconClassName} aria-hidden="true" />
        </button>
      ) : (
        (trailingHint ?? null)
      )}
    </div>
  );
}
