import type React from 'react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { AlertCircle, CheckCircle2, Lock, X } from 'lucide-react';
import type { ConflictEvent } from '../../hooks/useLiveSync';
import type { GridLockTone } from './lockState';
import type { SubmitNotice } from './types';
import { IconButton, StatusBanner } from '../ui';
import { hasOpenDialog } from '../ui/dialogStack';

/** Vertical clearance (1rem) below floating top-anchored grid banners. */
const GRID_BANNER_GAP_PX = 16;

/** Active measured heights (px) for mounted floating grid banners. */
const activeGridBannerOffsets = new Map<symbol, number>();

function syncGridBannerOffset(): void {
  if (typeof document === 'undefined') return;
  let maxOffset = 0;
  for (const offset of activeGridBannerOffsets.values()) {
    if (offset > maxOffset) maxOffset = offset;
  }
  document.documentElement.style.setProperty(
    '--grid-banner-offset',
    maxOffset > 0 ? `${maxOffset}px` : '0px',
  );
}

/**
 * Publishes a mounted floating grid banner's live height into
 * `--grid-banner-offset` (WCAG 2.2 SC 2.4.11 / Technique C43) and dismisses
 * the banner on `Escape` without moving keyboard focus when no modal dialog
 * is open.
 */
function useGridBannerOverlay(
  bannerRef: React.RefObject<HTMLElement | null>,
  onDismiss: () => void,
): void {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useLayoutEffect(() => {
    if (typeof document === 'undefined') return;
    const el = bannerRef.current;
    if (!el) return;

    const token = Symbol('grid-banner');

    const updateOffset = () => {
      const computed =
        typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
          ? window.getComputedStyle(el)
          : null;
      if (computed?.position === 'static') {
        activeGridBannerOffsets.set(token, 0);
        syncGridBannerOffset();
        return;
      }
      const rect = el.getBoundingClientRect();
      const height = Math.ceil(rect.height || el.offsetHeight || 0);
      activeGridBannerOffsets.set(token, height + GRID_BANNER_GAP_PX);
      syncGridBannerOffset();
    };

    updateOffset();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(updateOffset);
      observer.observe(el);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', updateOffset);
    }

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', updateOffset);
      }
      activeGridBannerOffsets.delete(token);
      syncGridBannerOffset();
    };
  }, [bannerRef]);

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || event.isComposing) return;
      if (hasOpenDialog()) return;
      event.preventDefault();
      onDismissRef.current();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);
}

interface SubmitToastBannerProps {
  notice: SubmitNotice;
  onDismiss: () => void;
}

export const SubmitToastBanner: React.FC<SubmitToastBannerProps> = ({ notice, onDismiss }) => {
  const bannerRef = useRef<HTMLDivElement>(null);
  useGridBannerOverlay(bannerRef, onDismiss);

  return (
    <div
      ref={bannerRef}
      role="status"
      aria-live="polite"
      className="fixed top-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-3 rounded-2xl bg-surface-1/95 border border-emerald-500/50 shadow-2xl backdrop-blur-md text-on-surface text-sm animate-fade-in fade-in slide-in-from-top-4 duration-300"
    >
      <div className="w-8 h-8 rounded-xl bg-emerald-500/20 text-positive flex items-center justify-center shrink-0">
        <CheckCircle2 className="w-5 h-5" />
      </div>
      <div>
        <p className="font-bold text-on-surface leading-tight">
          {notice.pendingSubjects ? (
            <>
              <span className="text-caution">{notice.pupilName}</span>{' '}
              {notice.submittedAny ? 'teilweise eingereicht' : 'noch offen'}
            </>
          ) : (
            <>
              <span className="text-positive">{notice.pupilName}</span> erfolgreich eingereicht!
            </>
          )}
        </p>
        <p className="text-sm text-on-surface-muted mt-0.5">
          {notice.pendingSubjects ? (
            <span>
              Offen: {notice.pendingSubjects.join(', ')}. Bitte ergänzen und erneut einreichen.
            </span>
          ) : notice.allDone ? (
            <span className="text-caution font-bold">
              🎉 Alle Schüler dieser Klasse sind jetzt bewertet!
            </span>
          ) : (
            <span>
              ➔ Automatisch weiter zu:{' '}
              <strong className="text-caution">{notice.nextPupilName}</strong>
            </span>
          )}
        </p>
      </div>
      <IconButton
        label="Schließen"
        tooltip
        size="sm"
        onClick={onDismiss}
        className="text-on-surface-muted hover:text-on-surface hover:bg-surface-2 ml-2"
      >
        <X className="w-4 h-4" />
      </IconButton>
    </div>
  );
};

interface ConflictBannerProps {
  conflict: ConflictEvent;
  onClear: () => void;
}

export const ConflictBanner: React.FC<ConflictBannerProps> = ({ conflict, onClear }) => {
  const bannerRef = useRef<HTMLElement>(null);
  useGridBannerOverlay(bannerRef, onClear);

  return (
    <StatusBanner
      ref={bannerRef}
      tone="warning"
      liveMode="assertive"
      icon={<AlertCircle className="w-5 h-5" />}
      action={
        <button
          type="button"
          onClick={onClear}
          className="focus-ring px-2.5 py-1 rounded-lg bg-surface-0 text-on-surface text-sm hover:bg-surface-2"
        >
          OK
        </button>
      }
      className="fixed top-20 right-6 z-50 max-w-md p-4 rounded-2xl border-0 bg-accent text-on-accent font-bold shadow-lg animate-bounce"
    >
      <span className="text-sm">{conflict.message}</span>
    </StatusBanner>
  );
};

interface GridLockBannerProps {
  message: string;
  tone: GridLockTone;
}

const LOCK_BANNER_TONE_CLASSES: Record<Exclude<GridLockTone, null>, string> = {
  warning: 'bg-amber-500/10 border-amber-400/30 text-caution',
  danger: 'bg-rose-500/15 border-rose-500/35 text-critical',
  info: 'bg-surface-2/80 border-hairline-strong text-on-surface',
};

export const GridLockBanner: React.FC<GridLockBannerProps> = ({ message, tone }) => {
  const toneClass = LOCK_BANNER_TONE_CLASSES[tone ?? 'info'];
  return (
    <div
      role="status"
      aria-live="polite"
      className={`w-full px-3.5 py-2.5 rounded-xl border flex items-center gap-2.5 text-sm font-medium ${toneClass}`}
    >
      <Lock className="w-4 h-4 shrink-0 opacity-90" />
      <span>{message}</span>
    </div>
  );
};
