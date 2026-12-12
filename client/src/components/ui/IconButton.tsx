import React from 'react';
import type { ButtonVariant } from './Button';

export type IconButtonVariant = ButtonVariant;
export type IconButtonSize = 'xs' | 'sm' | 'md' | 'lg';

/*
  Reuses the --btn-* component tokens from index.css so light/dark/beamer
  themes style icon buttons consistently with Button.tsx.
*/
const VARIANT: Record<IconButtonVariant, string> = {
  primary: 'bg-(--btn-primary-bg) hover:bg-(--btn-primary-bg-hover) text-(--btn-primary-fg) shadow-md',
  secondary:
    'bg-(--btn-secondary-bg) hover:bg-(--btn-secondary-bg-hover) text-(--btn-secondary-fg) border border-(--btn-secondary-border)',
  ghost: 'bg-transparent hover:bg-(--btn-ghost-bg-hover) text-(--btn-secondary-fg) border border-transparent',
  danger: 'bg-(--btn-danger-bg) hover:bg-(--btn-danger-bg-hover) text-(--btn-danger-fg) shadow-md',
  success: 'bg-(--btn-success-bg) hover:bg-(--btn-success-bg-hover) text-(--btn-success-fg) shadow-md',
  info: 'bg-(--btn-info-bg) hover:bg-(--btn-info-bg-hover) text-(--btn-info-fg) shadow-md',
};

const SIZE: Record<IconButtonSize, string> = {
  xs: 'min-h-6 min-w-6 p-1 rounded-md',
  sm: 'min-h-[32px] min-w-[32px] p-1.5 rounded-lg',
  md: 'min-h-[36px] min-w-[36px] p-2 rounded-xl',
  lg: 'min-h-[44px] min-w-[44px] p-2.5 rounded-xl',
};

export interface IconButtonProps
  extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Required accessible name announced by screen readers (`aria-label`). */
  label: string;
  /** Mirror `label` into `title` for hover tooltips without relying on `title` alone. */
  tooltip?: boolean;
  variant?: IconButtonVariant;
  size?: IconButtonSize;
  /** Decorative icon element (automatically marked `aria-hidden="true"`). */
  children: React.ReactNode;
}

function decorateIcon(node: React.ReactNode): React.ReactNode {
  if (React.isValidElement<Record<string, unknown>>(node)) {
    return React.cloneElement(node, {
      'aria-hidden': true,
      focusable: 'false',
    });
  }
  return node;
}

/** Accessible icon-only button primitive: requires `label` (`aria-label`) and hides decorative icon SVG. */
export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  {
    label,
    tooltip = false,
    variant = 'ghost',
    size = 'md',
    className = '',
    type = 'button',
    title,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={tooltip ? label : title}
      className={`pressable focus-ring inline-flex items-center justify-center transition disabled:opacity-40 disabled:cursor-not-allowed ${VARIANT[variant]} ${SIZE[size]} ${className}`}
      {...rest}
    >
      {React.Children.map(children, decorateIcon)}
    </button>
  );
});
