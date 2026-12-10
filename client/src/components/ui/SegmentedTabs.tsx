import React, { useCallback, useRef } from 'react';

export type SegmentedTabsMode = 'tabs' | 'toggle';
export type SegmentedTabsVariant = 'segmented' | 'custom';

export interface SegmentedTabItem<V extends string = string> {
  value: V;
  label: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  /** Optional explicit DOM id for the button (useful in mode="tabs" for tabpanel aria-labelledby). */
  id?: string;
  /** Optional id of the controlled tabpanel (used in mode="tabs" for aria-controls). */
  controls?: string;
  /** Optional class applied to this item when active (used with variant="custom" or to extend). */
  activeClassName?: string;
  /** Optional class applied to this item when inactive. */
  inactiveClassName?: string;
  /** Optional class applied to this item regardless of active state. */
  className?: string;
  title?: string;
  disabled?: boolean;
}

export interface SegmentedTabsProps<V extends string = string> {
  /**
   * Semantic ARIA mode:
   * - `tabs`: renders `role="tablist"` + `role="tab"` + `aria-selected` + `aria-controls` +
   *   roving `tabIndex` + `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation.
   * - `toggle`: renders `role="group"` + `<button type="button" aria-pressed="...">`.
   */
  mode: SegmentedTabsMode;
  /** Accessible name for the tablist or toggle group. */
  'aria-label'?: string;
  /** Reference to an external label element for the tablist or toggle group. */
  'aria-labelledby'?: string;
  /** Currently active item value. */
  value: V;
  /** Ordered list of items to render. */
  items: readonly SegmentedTabItem<V>[];
  /** Called when the user selects a new item. */
  onChange: (value: V) => void;
  /**
   * Visual styling preset:
   * - `segmented` (default): reuses `.segmented` and `.segmented-item` token classes from `index.css`.
   * - `custom`: lets the caller provide full container/item classes while preserving `.focus-ring`.
   */
  variant?: SegmentedTabsVariant;
  /** Additional classes for the container element. */
  className?: string;
  /** Additional classes applied to every item button. */
  itemClassName?: string;
  /** Default active class applied to active items (can be overridden per item via `item.activeClassName`). */
  activeItemClassName?: string;
  /** Default inactive class applied to inactive items (can be overridden per item via `item.inactiveClassName`). */
  inactiveItemClassName?: string;
}

/**
 * Accessible segmented control supporting both WAI-ARIA `tabs` (`role="tablist"` / `role="tab"`)
 * and `toggle` (`role="group"` / `aria-pressed`) semantics.
 */
export function SegmentedTabs<V extends string = string>({
  mode,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  value,
  items,
  onChange,
  variant = 'segmented',
  className = '',
  itemClassName = '',
  activeItemClassName = '',
  inactiveItemClassName = '',
}: SegmentedTabsProps<V>) {
  const buttonRefs = useRef<Map<V, HTMLButtonElement>>(new Map());

  const setButtonRef = useCallback((itemValue: V, node: HTMLButtonElement | null) => {
    if (node) {
      buttonRefs.current.set(itemValue, node);
    } else {
      buttonRefs.current.delete(itemValue);
    }
  }, []);

  const enabledItems = items.filter((item) => !item.disabled);
  const activeTabStopValue: V | undefined = enabledItems.some((item) => item.value === value)
    ? value
    : enabledItems[0]?.value;

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (mode !== 'tabs' || enabledItems.length === 0) return;

    const currentIdx = enabledItems.findIndex((item) => item.value === value);
    let nextIdx: number | null = null;

    switch (event.key) {
      case 'ArrowRight':
        nextIdx = currentIdx < 0 ? 0 : (currentIdx + 1) % enabledItems.length;
        break;
      case 'ArrowLeft':
        nextIdx =
          currentIdx < 0
            ? enabledItems.length - 1
            : (currentIdx - 1 + enabledItems.length) % enabledItems.length;
        break;
      case 'Home':
        nextIdx = 0;
        break;
      case 'End':
        nextIdx = enabledItems.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    const nextItem = enabledItems[nextIdx];
    if (!nextItem) return;
    onChange(nextItem.value);
    buttonRefs.current.get(nextItem.value)?.focus();
  };

  const containerBaseClass = variant === 'segmented' ? 'segmented' : '';
  const itemBaseClass = variant === 'segmented' ? 'segmented-item focus-ring' : 'focus-ring';

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Keyboard navigation is active when role is 'tablist' (mode === 'tabs').
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: Both 'tablist' and 'group' roles support aria-label and aria-labelledby.
    <div
      role={mode === 'tabs' ? 'tablist' : 'group'}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-orientation={mode === 'tabs' ? 'horizontal' : undefined}
      onKeyDown={mode === 'tabs' ? handleTabListKeyDown : undefined}
      className={`${containerBaseClass} ${className}`.trim()}
    >
      {items.map((item) => {
        const isSelected = item.value === value;
        const isTabStop = mode === 'tabs' ? item.value === activeTabStopValue : undefined;
        const stateClass = isSelected
          ? (item.activeClassName ?? activeItemClassName)
          : (item.inactiveClassName ?? inactiveItemClassName);

        return (
          // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-selected is only passed when role is 'tab' (mode === 'tabs').
          <button
            key={item.value}
            ref={(node) => setButtonRef(item.value, node)}
            id={item.id}
            type="button"
            role={mode === 'tabs' ? 'tab' : undefined}
            aria-selected={mode === 'tabs' ? isSelected : undefined}
            aria-controls={mode === 'tabs' ? item.controls : undefined}
            aria-pressed={mode === 'toggle' ? isSelected : undefined}
            tabIndex={mode === 'tabs' ? (isTabStop ? 0 : -1) : undefined}
            disabled={item.disabled}
            title={item.title}
            onClick={() => {
              if (!item.disabled) onChange(item.value);
            }}
            className={`${itemBaseClass} ${itemClassName} ${stateClass} ${item.className ?? ''}`.trim()}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge}
          </button>
        );
      })}
    </div>
  );
}
