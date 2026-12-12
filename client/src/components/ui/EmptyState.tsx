import React from 'react';

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
  /** Semantic heading level when used as a top-level view state (defaults to <p>). */
  headingLevel?: 1 | 2 | 3;
  /** When true, applies polite live-region semantics for dynamic empty states. */
  announce?: boolean;
}

/** Consistent empty/error panel: icon, headline, one line of guidance, optional action. */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
  headingLevel,
  announce = false,
}) => {
  const TitleTag = headingLevel ? (`h${headingLevel}` as const) : 'p';
  return (
    <div
      role={announce ? 'status' : undefined}
      aria-atomic={announce ? 'true' : undefined}
      className={`surface-1 rounded-2xl px-6 py-14 text-center text-on-surface-muted ${className}`}
    >
      {icon && (
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-2/70 text-on-surface-muted">
          {icon}
        </div>
      )}
      <TitleTag className="text-base font-bold text-on-surface">{title}</TitleTag>
      {description && (
        <p className="mx-auto mt-1 max-w-md text-sm text-on-surface-muted">{description}</p>
      )}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  );
};
