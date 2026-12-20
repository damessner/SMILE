import React, { useId, useState } from 'react';
import type { SoftLock } from '../../hooks/useLiveSync';
import { IconButton } from '../ui';

// 5 Smileys buttons
const RATING_BUTTONS = [
  {
    val: 'crown',
    label: (
      <div className="flex flex-col items-center justify-center leading-none gap-0.5">
        <span className="text-2xs leading-none">👑</span>
        <span className="text-sm leading-none">😊</span>
      </div>
    ),
    activeBg:
      'bg-amber-400 text-on-accent font-bold shadow-md scale-105 border-2 border-amber-300 ring-2 ring-amber-400/40',
    title: 'Hervorragend (Krone)',
  },
  {
    val: 'smile',
    label: <span className="text-lg leading-none">😊</span>,
    activeBg:
      'bg-(--btn-success-bg) text-(--btn-success-fg) font-bold shadow-md scale-105 border-2 border-positive ring-2 ring-positive/40',
    title: 'Gut (😊)',
  },
  {
    val: 'struggle',
    label: <span className="text-lg leading-none">😖</span>,
    activeBg:
      'bg-(--btn-primary-bg) text-(--btn-primary-fg) font-bold shadow-md scale-105 border-2 border-accent ring-2 ring-accent/40',
    title: 'Mit Mühe (😖)',
  },
  {
    val: 'sad',
    label: <span className="text-lg leading-none">😢</span>,
    activeBg:
      'bg-(--btn-danger-bg) text-(--btn-danger-fg) font-bold shadow-md scale-105 border-2 border-critical ring-2 ring-critical/40',
    title: 'Traurig (😢)',
  },
  {
    val: 'newstart',
    label: <span className="text-lg leading-none">🔄</span>,
    activeBg:
      'bg-(--btn-info-bg) text-(--btn-info-fg) font-bold shadow-md scale-105 border-2 border-info ring-2 ring-info/40',
    title: 'Neustart (🔄)',
  },
];

function isRatingActive(val: string, currentRating: string | undefined): boolean {
  return (
    currentRating === val ||
    (val === 'crown' && currentRating === '++') ||
    (val === 'smile' && currentRating === '+') ||
    (val === 'struggle' && (currentRating === 'strain' || currentRating === 'o')) ||
    (val === 'sad' && currentRating === '-') ||
    (val === 'newstart' && currentRating === 'restart')
  );
}

interface CriterionItemCellProps {
  itemKey: string;
  description?: string;
  currentRating?: string;
  softLock?: SoftLock;
  writeBlocked: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onSelectRating: (rating: string) => void;
}

const KEYBOARD_RATING_MAP: Record<string, string> = {
  '1': 'crown',
  '2': 'smile',
  '3': 'struggle',
  '4': 'sad',
  '5': 'newstart',
  '0': '',
  Backspace: '',
  Delete: '',
};

export const CriterionItemCell: React.FC<CriterionItemCellProps> = ({
  itemKey,
  description,
  currentRating,
  softLock,
  writeBlocked,
  onFocus,
  onBlur,
  onSelectRating,
}) => {
  const isLocked = writeBlocked || !!softLock;
  const descriptionId = useId();
  const hasDescription = Boolean(description?.trim());
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);
  const [escapeCollapsed, setEscapeCollapsed] = useState(false);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      if (isDescriptionExpanded || !escapeCollapsed) {
        e.preventDefault();
        e.stopPropagation();
        setIsDescriptionExpanded(false);
        setEscapeCollapsed(true);
      }
      return;
    }
    if (isLocked || e.ctrlKey || e.metaKey || e.altKey) return;
    if (Object.prototype.hasOwnProperty.call(KEYBOARD_RATING_MAP, e.key)) {
      e.preventDefault();
      onSelectRating(KEYBOARD_RATING_MAP[e.key]!);
    }
  };

  const handleContainerBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setEscapeCollapsed(false);
    }
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: Composite rating cell with keyboard shortcuts and blur handling uses role="group" on a div rather than fieldset.
    <div
      role="group"
      aria-labelledby={hasDescription ? descriptionId : undefined}
      aria-label={hasDescription ? undefined : itemKey}
      tabIndex={isLocked ? -1 : 0}
      onKeyDown={handleKeyDown}
      onBlur={handleContainerBlur}
      className={`group crit-cell bg-surface-1 border rounded-xl p-2.5 @md:p-3 flex flex-col justify-between transition focus-ring ${
        softLock
          ? 'border-amber-400/50 bg-amber-500/5'
          : 'border-hairline/80 hover:border-hairline-strong'
      }`}
    >
      <div>
        <div className="flex items-center justify-between gap-1 mb-1">
          <span className="text-2xs font-bold text-on-surface-muted uppercase tracking-wider">
            {itemKey}
          </span>
          <div className="flex items-center gap-1">
            {softLock && (
              <span className="text-2xs text-caution animate-pulse font-bold flex items-center gap-1">
                <span>✏️</span>
                <span>{softLock.teacherShort || softLock.teacherName} tippt...</span>
              </span>
            )}
            {description && (
              <button
                type="button"
                aria-expanded={isDescriptionExpanded}
                aria-controls={descriptionId}
                aria-label={
                  isDescriptionExpanded
                    ? 'Beschreibung einklappen'
                    : 'Beschreibung vollständig anzeigen'
                }
                onClick={() => {
                  setEscapeCollapsed(false);
                  setIsDescriptionExpanded((prev) => !prev);
                }}
                className="hidden pointer-coarse:inline-flex items-center justify-center pointer-coarse:min-h-11 pointer-coarse:min-w-11 px-2 -mr-1 text-2xs font-semibold text-on-surface-muted hover:text-on-surface rounded-lg focus-ring transition"
              >
                {isDescriptionExpanded ? 'Weniger' : 'Mehr'}
              </button>
            )}
          </div>
        </div>
        <p
          id={hasDescription ? descriptionId : undefined}
          className={`crit-desc text-2xs @sm:text-sm text-on-surface-variant font-medium leading-snug mb-2 transition-all cursor-default ${
            isDescriptionExpanded
              ? 'line-clamp-none'
              : escapeCollapsed
                ? 'line-clamp-2'
                : 'line-clamp-2 hover:line-clamp-none group-focus:line-clamp-none group-focus-within:line-clamp-none'
          }`}
        >
          {description}
        </p>
      </div>

      {/* Smileys Row */}
      <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-hairline/60">
        {RATING_BUTTONS.map((btn) => {
          const isActive = isRatingActive(btn.val, currentRating);

          return (
            <button
              key={btn.val}
              type="button"
              disabled={isLocked}
              title={btn.title}
              aria-label={btn.title}
              aria-pressed={isActive}
              onFocus={onFocus}
              onBlur={onBlur}
              onClick={() => {
                // Tapping the active button deselects it to blank!
                const nextVal = isActive ? '' : btn.val;
                onSelectRating(nextVal);
              }}
              className={`flex-1 min-w-0 max-w-[40px] pointer-coarse:max-w-[44px] h-8 sm:h-8.5 pointer-coarse:h-11 rounded-lg flex items-center justify-center transition active:scale-90 disabled:opacity-40 ${
                isActive
                  ? btn.activeBg
                  : 'bg-surface-2/80 hover:bg-surface-3/80 hover:scale-105 border border-hairline-strong/60 text-on-surface-variant'
              }`}
            >
              {btn.label}
            </button>
          );
        })}

        {/* Reset / Deselect Button (Explicit Blank) */}
        {currentRating && currentRating !== 'n.b.' && currentRating !== '' && (
          <IconButton
            variant="secondary"
            size="xs"
            disabled={isLocked}
            label="Bewertung löschen"
            title="Bewertung löschen (Leer)"
            onClick={() => onSelectRating('')}
            className="w-6 h-6 pointer-coarse:w-9 pointer-coarse:h-9 hover:bg-rose-500/20 hover:text-critical text-2xs font-bold ml-0.5"
          >
            <span aria-hidden="true">✕</span>
          </IconButton>
        )}
      </div>
    </div>
  );
};
