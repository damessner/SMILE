import React from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';

export type SortDirection = 'asc' | 'desc';

export interface SortableHeaderProps<K extends string = string> {
  /** Visible column header content (may include decorative emojis or icons). */
  label: React.ReactNode;
  /**
   * Explicit plain-text accessible name for the sort button (WCAG ARIA14),
   * e.g. "Nach Gelb sortieren", so decorative emojis do not collide with sibling controls.
   */
  sortLabel: string;
  /** Key identifying this sortable column. */
  sortKey: K;
  /** Currently active sort key. */
  currentKey: K;
  /** Current sort direction for the active sort key. */
  dir: SortDirection;
  /** Invoked when the user activates the sort button. */
  onSort: (key: K) => void;
  /** Additional classes for the <th> element (e.g. text alignment and color). */
  className?: string;
  /** Additional classes for the inner <button> element. */
  buttonClassName?: string;
  /** Optional tooltip text (defaults to sortLabel). */
  title?: string;
}

/**
 * Accessible sortable table column header.
 *
 * Renders a native `<th scope="col" aria-sort="...">` containing a keyboard-focusable
 * `<button type="button">` with `.focus-ring` styling (WCAG 2.2 SC 2.1.1 & 4.1.2,
 * Techniques G108, G202, ARIA14).
 */
export function SortableHeader<K extends string = string>({
  label,
  sortLabel,
  sortKey,
  currentKey,
  dir,
  onSort,
  className = '',
  buttonClassName = '',
  title,
}: SortableHeaderProps<K>) {
  const isActive = currentKey === sortKey;
  const ariaSort: React.AriaAttributes['aria-sort'] = isActive
    ? dir === 'asc'
      ? 'ascending'
      : 'descending'
    : 'none';

  return (
    <th scope="col" aria-sort={ariaSort} className={`py-2.5 px-3 select-none ${className}`}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        aria-label={sortLabel}
        title={title ?? sortLabel}
        className={`focus-ring inline-flex items-center gap-1 cursor-pointer hover:text-on-surface transition rounded px-1 -mx-1 min-h-6 min-w-6 py-1 -my-1 ${buttonClassName}`}
      >
        <span aria-hidden="true">{label}</span>
        {isActive ? (
          dir === 'asc' ? (
            <ArrowUp className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <ArrowDown className="w-3 h-3 shrink-0" aria-hidden="true" />
          )
        ) : (
          <ChevronsUpDown className="w-3 h-3 opacity-40 shrink-0" aria-hidden="true" />
        )}
      </button>
    </th>
  );
}
