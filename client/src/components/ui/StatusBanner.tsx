import React from 'react';
import { X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { IconButton } from './IconButton';

export type StatusBannerTone = 'error' | 'warning' | 'success' | 'info';
export type StatusBannerDensity = 'banner' | 'inline';
export type StatusBannerLiveMode = 'assertive' | 'polite' | 'off';

const BANNER_TONE_CLASSES: Record<StatusBannerTone, string> = {
  error: 'bg-critical/10 border-critical/30 text-critical',
  warning: 'bg-caution/10 border-caution/30 text-caution',
  success: 'bg-positive/10 border-positive/30 text-positive',
  info: 'bg-info/10 border-info/30 text-info',
};

const INLINE_TONE_CLASSES: Record<StatusBannerTone, string> = {
  error: 'text-critical',
  warning: 'text-caution',
  success: 'text-positive',
  info: 'text-info',
};

export interface StatusBannerProps
  extends Omit<React.HTMLAttributes<HTMLElement>, 'children'> {
  tone?: StatusBannerTone;
  density?: StatusBannerDensity;
  liveMode?: StatusBannerLiveMode;
  persistRegion?: boolean;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  dismissLabel?: string;
  as?: 'div' | 'span';
  children?: React.ReactNode;
}

function resolveLiveProps(
  tone: StatusBannerTone,
  liveMode?: StatusBannerLiveMode,
): {
  role?: 'alert' | 'status';
  'aria-atomic'?: 'true';
  'aria-live'?: 'off';
} {
  const mode: StatusBannerLiveMode = liveMode ?? (tone === 'error' ? 'assertive' : 'polite');
  if (mode === 'off') {
    return { 'aria-live': 'off' };
  }
  if (mode === 'assertive') {
    return { role: 'alert', 'aria-atomic': 'true' };
  }
  return { role: 'status', 'aria-atomic': 'true' };
}

/**
 * Shared inline status and error feedback primitive with WCAG 2.2 SC 4.1.3
 * live-region semantics. Never moves keyboard focus on mount.
 */
export const StatusBanner: React.FC<StatusBannerProps> = ({
  tone = 'info',
  density = 'banner',
  liveMode,
  persistRegion = false,
  icon,
  action,
  onDismiss,
  dismissLabel = 'Schließen',
  as,
  className,
  children,
  ...rest
}) => {
  const hasContent =
    children !== null && children !== undefined && children !== false && children !== '';

  if (!hasContent && !persistRegion) {
    return null;
  }

  const Tag = as ?? (density === 'inline' ? 'span' : 'div');
  const liveProps = resolveLiveProps(tone, liveMode);

  if (!hasContent && persistRegion) {
    return <Tag {...liveProps} {...rest} className="sr-only" />;
  }

  if (density === 'inline') {
    return (
      <Tag
        {...liveProps}
        {...rest}
        className={twMerge(
          'inline-flex items-center gap-1.5 text-2xs font-bold',
          INLINE_TONE_CLASSES[tone],
          className,
        )}
      >
        {icon && (
          <span aria-hidden="true" className="inline-flex shrink-0 items-center">
            {icon}
          </span>
        )}
        <span>{children}</span>
        {action && <span className="inline-flex shrink-0 items-center">{action}</span>}
        {onDismiss && (
          <IconButton
            size="xs"
            variant="ghost"
            label={dismissLabel}
            onClick={onDismiss}
            className="text-current opacity-80 hover:opacity-100"
          >
            <X className="h-3 w-3" />
          </IconButton>
        )}
      </Tag>
    );
  }

  const hasChrome = Boolean(icon || action || onDismiss);

  return (
    <Tag
      {...liveProps}
      {...rest}
      className={twMerge(
        'rounded-xl border px-3 py-2.5 text-sm',
        hasChrome && 'flex items-center justify-between gap-3',
        BANNER_TONE_CLASSES[tone],
        className,
      )}
    >
      {hasChrome ? (
        <>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {icon && (
              <span aria-hidden="true" className="inline-flex shrink-0 items-center">
                {icon}
              </span>
            )}
            <div className="min-w-0 flex-1">{children}</div>
          </div>
          {(action || onDismiss) && (
            <div className="flex shrink-0 items-center gap-2">
              {action}
              {onDismiss && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label={dismissLabel}
                  className="focus-ring rounded-lg p-1 text-current opacity-80 transition hover:opacity-100"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        children
      )}
    </Tag>
  );
};
