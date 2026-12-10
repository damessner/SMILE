import React, { createContext, useCallback, useContext, useRef } from 'react';

type ListboxValue = string | number;

interface ListboxContextValue {
  selectedValue: ListboxValue | null | undefined;
  activeTabStopValue: ListboxValue | undefined;
  onSelect: (value: ListboxValue) => void;
  registerOption: (value: ListboxValue, element: HTMLElement | null) => void;
}

const ListboxContext = createContext<ListboxContextValue | null>(null);

export interface ListboxProps<V extends ListboxValue = ListboxValue>
  extends Omit<React.HTMLAttributes<HTMLDivElement>, 'onChange' | 'onSelect'> {
  /** Currently selected option value. */
  value: V | null | undefined;
  /** Ordered list of rendered option values for roving tabIndex and keyboard navigation. */
  options: readonly V[];
  /** Called when an option is selected via click or keyboard (ArrowDown, ArrowUp, Home, End). */
  onSelect: (value: V) => void;
  children: React.ReactNode;
}

/**
 * Accessible listbox container with roving `tabIndex` and keyboard navigation.
 *
 * Implements WAI-ARIA 1.2 `role="listbox"` with `ArrowDown`, `ArrowUp`, `Home`, and `End`
 * navigation (WCAG 2.2 SC 2.1.1 & 4.1.2, Technique G90), updating selection and moving
 * DOM focus to the newly active option element.
 */
export function Listbox<V extends ListboxValue = ListboxValue>({
  value,
  options,
  onSelect,
  onKeyDown,
  children,
  ...rest
}: ListboxProps<V>) {
  const optionRefs = useRef<Map<ListboxValue, HTMLElement>>(new Map());

  const registerOption = useCallback((optionValue: ListboxValue, element: HTMLElement | null) => {
    if (element) {
      optionRefs.current.set(optionValue, element);
    } else {
      optionRefs.current.delete(optionValue);
    }
  }, []);

  const activeTabStopValue: ListboxValue | undefined =
    value != null && options.includes(value) ? value : options[0];

  const handleSelect = useCallback(
    (nextValue: ListboxValue) => {
      onSelect(nextValue as V);
    },
    [onSelect],
  );

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    onKeyDown?.(event);
    if (event.defaultPrevented || options.length === 0) return;

    let nextIdx: number | null = null;
    const currentIdx = value != null ? options.indexOf(value) : -1;

    switch (event.key) {
      case 'ArrowDown':
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % options.length;
        break;
      case 'ArrowUp':
        nextIdx =
          currentIdx < 0
            ? options.length - 1
            : (currentIdx - 1 + options.length) % options.length;
        break;
      case 'Home':
        nextIdx = 0;
        break;
      case 'End':
        nextIdx = options.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextValue = options[nextIdx];
    if (nextValue === undefined) return;
    onSelect(nextValue);
    optionRefs.current.get(nextValue)?.focus();
  };

  return (
    <ListboxContext.Provider
      value={{
        selectedValue: value,
        activeTabStopValue,
        onSelect: handleSelect,
        registerOption,
      }}
    >
      <div role="listbox" onKeyDown={handleKeyDown} {...rest}>
        {children}
      </div>
    </ListboxContext.Provider>
  );
}

export interface ListboxOptionProps<V extends ListboxValue = ListboxValue>
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'value' | 'onSelect'> {
  /** Option value matched against the parent Listbox `value`. */
  value: V;
  children: React.ReactNode;
}

/**
 * Accessible option item inside a `Listbox`.
 *
 * Renders `role="option"`, `aria-selected`, and roving `tabIndex` (`0` for the active
 * tab stop, `-1` for all other options) with `.focus-ring` focus styling.
 */
export function ListboxOption<V extends ListboxValue = ListboxValue>({
  value,
  className = '',
  onClick,
  children,
  ...rest
}: ListboxOptionProps<V>) {
  const ctx = useContext(ListboxContext);
  if (!ctx) {
    throw new Error('ListboxOption must be rendered inside a Listbox');
  }

  const isSelected = ctx.selectedValue === value;
  const isTabStop = ctx.activeTabStopValue === value;

  const setRef = useCallback(
    (node: HTMLButtonElement | null) => {
      ctx.registerOption(value, node);
    },
    [ctx, value],
  );

  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    ctx.onSelect(value);
    onClick?.(event);
  };

  return (
    <button
      ref={setRef}
      type="button"
      role="option"
      aria-selected={isSelected}
      tabIndex={isTabStop ? 0 : -1}
      onClick={handleClick}
      className={`focus-ring ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
