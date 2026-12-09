import React from 'react';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  className?: string;
}

/** Consistent empty/error panel: icon, headline, one line of guidance, optional action. */
export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  className = '',
}) => (
  <div className={`surface-1 rounded-2xl px-6 py-14 text-center text-on-surface-muted ${className}`}>
    {icon && <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-surface-2/70 text-on-surface-muted">{icon}</div>}
    <p className="text-base font-bold text-on-surface">{title}</p>
    {description && <p className="mx-auto mt-1 max-w-md text-sm text-on-surface-muted/80">{description}</p>}
    {action && <div className="mt-4 flex justify-center">{action}</div>}
  </div>
);