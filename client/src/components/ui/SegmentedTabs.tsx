import React, { useCallback, useRef } from 'react';

export type SegmentedTabsMode = 'tabs' | 'toggle';
export type SegmentedTabsVariant = 'segmented' | 'custom';

export interface SegmentedTabItem<V extends string = string> {
  value: V;
  /** Visible text or inline label rendered inside a span (omit when supplying custom `content`). */
  label?: React.ReactNode;
  /** Optional full custom body for multi-line cards/buttons (rendered directly inside `<button>`). */
  content?: React.ReactNode;
  icon?: React.ReactNode;
  badge?: React.ReactNode;
  /** Optional explicit accessible name override for the button. */
  ariaLabel?: string;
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
  /**
   * Optional shared id prefix for `mode="tabs"`. When provided, each tab receives
   * `id="${idPrefix}-tab-${value}"` and `aria-controls="${idPrefix}-panel-${value}"`
   * (unless explicitly overridden by `item.id` / `item.controls`), matching `<TabPanel>`.
   */
  idPrefix?: string;
  /** Currently active item value, or `null` when no option is selected (e.g., unrated toggle group). */
  value: V | null;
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

export interface TabPanelProps<V extends string = string> {
  /** Shared prefix matching `SegmentedTabs`'s `idPrefix`. */
  idPrefix: string;
  /** Tab value this panel corresponds to. */
  value: V;
  /** Optional explicit panel DOM id override (defaults to `${idPrefix}-panel-${value}`). */
  id?: string;
  /** Optional explicit `aria-labelledby` override (defaults to `${idPrefix}-tab-${value}`). */
  labelledBy?: string;
  className?: string;
  children: React.ReactNode;
}

/**
 * Companion `role="tabpanel"` container wired to `<SegmentedTabs mode="tabs" idPrefix="..." />`.
 */
export function TabPanel<V extends string = string>({
  idPrefix,
  value,
  id,
  labelledBy,
  className,
  children,
}: TabPanelProps<V>) {
  return (
    <div
      role="tabpanel"
      id={id ?? `${idPrefix}-panel-${value}`}
      aria-labelledby={labelledBy ?? `${idPrefix}-tab-${value}`}
      className={className}
    >
      {children}
    </div>
  );
}

/**
 * Accessible segmented control supporting both WAI-ARIA `tabs` (`role="tablist"` / `role="tab"`)
 * and `toggle` (`role="group"` / `aria-pressed`) semantics.
 */
export function SegmentedTabs<V extends string = string>({
  mode,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  idPrefix,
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
  const activeTabStopValue: V | undefined =
    value !== null && enabledItems.some((item) => item.value === value)
      ? value
      : enabledItems[0]?.value;

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (mode !== 'tabs' || enabledItems.length === 0) return;

    const currentIdx = value === null ? -1 : enabledItems.findIndex((item) => item.value === value);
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
        const isSelected = value !== null && item.value === value;
        const isTabStop = mode === 'tabs' ? item.value === activeTabStopValue : undefined;
        const tabId =
          item.id ?? (mode === 'tabs' && idPrefix ? `${idPrefix}-tab-${item.value}` : undefined);
        const tabControls =
          item.controls ??
          (mode === 'tabs' && idPrefix ? `${idPrefix}-panel-${item.value}` : undefined);
        const stateClass = isSelected
          ? (item.activeClassName ?? activeItemClassName)
          : (item.inactiveClassName ?? inactiveItemClassName);

        return (
          // biome-ignore lint/a11y/useAriaPropsSupportedByRole: aria-selected is only passed when role is 'tab' (mode === 'tabs').
          <button
            key={item.value}
            ref={(node) => setButtonRef(item.value, node)}
            id={tabId}
            type="button"
            role={mode === 'tabs' ? 'tab' : undefined}
            aria-label={item.ariaLabel}
            aria-selected={mode === 'tabs' ? isSelected : undefined}
            aria-controls={mode === 'tabs' ? tabControls : undefined}
            aria-pressed={mode === 'toggle' ? isSelected : undefined}
            tabIndex={mode === 'tabs' ? (isTabStop ? 0 : -1) : undefined}
            disabled={item.disabled}
            title={item.title}
            onClick={() => {
              if (!item.disabled) onChange(item.value);
            }}
            className={`${itemBaseClass} ${itemClassName} ${stateClass} ${item.className ?? ''}`.trim()}
          >
            {item.content ?? (
              <>
                {item.icon}
                <span>{item.label}</span>
                {item.badge}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}
