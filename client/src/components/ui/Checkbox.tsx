import { Check } from 'lucide-react';
import React from 'react';

export interface CheckboxProps
  extends Omit<
    React.ButtonHTMLAttributes<HTMLButtonElement>,
    'role' | 'aria-checked' | 'type' | 'children'
  > {
  /** Whether the checkbox is currently checked. */
  checked: boolean;
  /** Called with the next checked state when activated via pointer or keyboard. */
  onCheckedChange?: (checked: boolean) => void;
}

/**
 * Shared accessible checkbox primitive (`role="checkbox"`).
 *
 * Uses a real CSS border bound to `--field-border` when unchecked so boundaries
 * clear WCAG 2.2 SC 1.4.11 (>= 3.0:1) across dark, beamer, and light themes and
 * remain visible in Windows Forced Colors (`forced-colors: active`), and enforces
 * a 24x24 CSS pixel minimum target size (`min-w-6 min-h-6 w-6 h-6`) per WCAG 2.2
 * SC 2.5.8 / Technique C42.
 */
export const Checkbox = React.forwardRef<HTMLButtonElement, CheckboxProps>(function Checkbox(
  { checked, onCheckedChange, onClick, disabled = false, className = '', ...rest },
  ref,
) {
  const handleClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    onClick?.(event);
    if (!disabled) {
      onCheckedChange?.(!checked);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: Shared custom checkbox primitive intentionally preserves role="checkbox" with real CSS borders for WCAG 1.4.11 and forced-colors.
    <button
      ref={ref}
      type="button"
      role="checkbox"
      aria-checked={checked}
      disabled={disabled}
      onClick={handleClick}
      className={`focus-ring min-w-6 min-h-6 w-6 h-6 rounded-md border flex items-center justify-center shrink-0 transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
        checked
          ? 'bg-emerald-400 border-emerald-400 text-on-accent'
          : 'bg-surface-lowest border-(--field-border) text-transparent hover:border-on-surface-variant'
      } ${className}`.trim()}
      {...rest}
    >
      {checked && <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />}
    </button>
  );
});
