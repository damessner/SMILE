import React from 'react';
import { X } from 'lucide-react';
import clsx from 'clsx';
import { IconButton } from './IconButton';

export type StatusBannerTone = 'error' | 'warning' | 'success' | 'info';
export type StatusBannerDensity = 'banner' | 'inline';
export type StatusBannerLiveMode = 'assertive' | 'polite' | 'off';

const BANNER_BG_CLASSES: Record<StatusBannerTone, string> = {
  error: 'bg-critical/10',
  warning: 'bg-caution/10',
  success: 'bg-positive/10',
  info: 'bg-info/10',
};

const BANNER_BORDER_CLASSES: Record<StatusBannerTone, string> = {
  error: 'border-critical/30',
  warning: 'border-caution/30',
  success: 'border-positive/30',
  info: 'border-info/30',
};

const TEXT_TONE_CLASSES: Record<StatusBannerTone, string> = {
  error: 'text-critical',
  warning: 'text-caution',
  success: 'text-positive',
  info: 'text-info',
};

function hasToken(className: string | undefined, pattern: RegExp): boolean {
  return Boolean(className && pattern.test(className));
}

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
  ref?: React.Ref<HTMLElement>;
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
  ref,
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
    return <Tag ref={ref as React.Ref<never>} {...liveProps} {...rest} className="sr-only" />;
  }

  const hasCustomTextColor = hasToken(
    className,
    /(?:^|\s)text-(?!(?:2xs|xs|sm|base|lg|xl|2xl|left|center|right|justify|wrap|nowrap|balance|pretty|ellipsis|clip)(?:\s|$))/,
  );

  if (density === 'inline') {
    const hasCustomTextSize = hasToken(
      className,
      /(?:^|\s)text-(?:2xs|xs|sm|base|lg|xl|2xl)(?:\s|$)/,
    );
    return (
      <Tag
        ref={ref as React.Ref<never>}
        {...liveProps}
        {...rest}
        className={clsx(
          'inline-flex items-center gap-1.5 font-bold',
          !hasCustomTextSize && 'text-2xs',
          !hasCustomTextColor && TEXT_TONE_CLASSES[tone],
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
  const hasCustomRadius = hasToken(className, /(?:^|\s)rounded(?:-|\s|$)/);
  const hasCustomPaddingX = hasToken(className, /(?:^|\s)px?-/);
  const hasCustomPaddingY = hasToken(className, /(?:^|\s)py?-/);
  const hasCustomBg = hasToken(className, /(?:^|\s)bg-/);
  const hasCustomBorderColor = hasToken(
    className,
    /(?:^|\s)border-(?!(?:0|2|4|8|x-|y-|t-|b-|l-|r-|solid|dashed|dotted|double|none|collapse|separate)(?:\s|$))/,
  );
  const hasCustomTextSize = hasToken(
    className,
    /(?:^|\s)text-(?:2xs|xs|sm|base|lg|xl|2xl)(?:\s|$)/,
  );

  return (
    <Tag
      ref={ref as React.Ref<never>}
      {...liveProps}
      {...rest}
      className={clsx(
        'border',
        !hasCustomRadius && 'rounded-xl',
        !hasCustomPaddingX && 'px-3',
        !hasCustomPaddingY && 'py-2.5',
        !hasCustomTextSize && 'text-sm',
        hasChrome && 'flex items-center justify-between gap-3',
        !hasCustomBg && BANNER_BG_CLASSES[tone],
        !hasCustomBorderColor && BANNER_BORDER_CLASSES[tone],
        !hasCustomTextColor && TEXT_TONE_CLASSES[tone],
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
