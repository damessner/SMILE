import React from 'react';
import { Check, Settings2, Zap } from 'lucide-react';
import type { BehaviorTag, BehaviorTagTargetType } from '../types';

export { BehaviorTagBadge, type BehaviorTagBadgeProps } from './BehaviorTagBadge';

export const BEHAVIOR_TAG_TARGET_LABELS: Record<BehaviorTagTargetType, string> = {
  green: 'Grüne Karte',
  yellow: 'Gelbe Karte',
  red: 'Rote Karte',
  timeout: 'Time-Out',
  cooldown: 'Cool-Down',
  stage_action: 'Stufenmaßnahme',
};

const ACTIVE_CHIP_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/20 border-emerald-400 text-positive shadow-sm',
  yellow: 'bg-amber-500/20 border-amber-400 text-caution shadow-sm',
  red: 'bg-rose-500/20 border-rose-400 text-critical shadow-sm',
  timeout: 'bg-orange-500/20 border-orange-400 text-warning shadow-sm',
  cooldown: 'bg-sky-500/20 border-sky-400 text-info shadow-sm',
  stage_action: 'bg-amber-500/20 border-amber-400 text-caution shadow-sm',
};

const ACTIVE_CHECK_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'text-positive',
  yellow: 'text-caution',
  red: 'text-critical',
  timeout: 'text-warning',
  cooldown: 'text-info',
  stage_action: 'text-caution',
};

const INSTANT_BADGE_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/15 text-positive',
  yellow: 'bg-amber-500/15 text-caution',
  red: 'bg-rose-500/15 text-critical',
  timeout: 'bg-orange-500/15 text-warning',
  cooldown: 'bg-sky-500/15 text-info',
  stage_action: 'bg-amber-500/15 text-caution',
};

const INSTANT_HOVER_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'hover:border-emerald-400/70 hover:bg-emerald-500/10',
  yellow: 'hover:border-amber-400/70 hover:bg-amber-500/10',
  red: 'hover:border-rose-400/70 hover:bg-rose-500/10',
  timeout: 'hover:border-orange-400/70 hover:bg-orange-500/10',
  cooldown: 'hover:border-sky-400/70 hover:bg-sky-500/10',
  stage_action: 'hover:border-amber-400/70 hover:bg-amber-500/10',
};

export interface BehaviorTagPickerProps {
  targetType: BehaviorTagTargetType;
  tags: BehaviorTag[];
  selectedTagId: string | null;
  onSelectTag: (tagId: string | null) => void;
  canManage?: boolean;
  onManageTags?: () => void;
  compact?: boolean;
  label?: string;
  disabled?: boolean;
  instantSubmit?: boolean;
}

/**
 * School-wide preset behavior tag selector rendered above optional/mandatory note fields.
 * Follows the approved Stitch mockup: uppercase label + optional "Tippen vergibt sofort"
 * badge / "Verwalten" link, 2-column grid of pill-style chips with active tint and trailing icon.
 */
export const BehaviorTagPicker: React.FC<BehaviorTagPickerProps> = ({
  targetType,
  tags,
  selectedTagId,
  onSelectTag,
  canManage = false,
  onManageTags,
  compact = false,
  label = 'Schulweite Verhaltenstags',
  disabled = false,
  instantSubmit = false,
}) => {
  const filtered = tags
    .filter((t) => t.targetType === targetType && t.isActive)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de'));

  if (filtered.length === 0 && !canManage) {
    return null;
  }

  return (
    <div className={compact ? 'space-y-2' : 'space-y-2.5'}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
          {label}
        </span>
        <div className="flex items-center gap-1.5">
          {instantSubmit && filtered.length > 0 && (
            <span
              className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-2xs font-semibold ${INSTANT_BADGE_STYLES[targetType]}`}
            >
              Tippen vergibt sofort
            </span>
          )}
          {canManage && onManageTags && (
            <button
              type="button"
              disabled={disabled}
              onClick={onManageTags}
              className="focus-ring inline-flex min-h-6 min-w-6 items-center gap-1 rounded-lg px-1.5 py-1 text-2xs font-semibold text-on-surface-muted transition hover:text-on-surface disabled:opacity-50"
            >
              <Settings2 className="h-3 w-3" aria-hidden="true" />
              <span>Verwalten</span>
            </button>
          )}
        </div>
      </div>

      {filtered.length > 0 ? (
        <div
          role="group"
          aria-label={label}
          className={compact ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-2'}
        >
          {filtered.map((tag) => {
            const isSelected = selectedTagId === tag.id;
            return (
              <button
                key={tag.id}
                type="button"
                disabled={disabled}
                aria-pressed={isSelected}
                onClick={() => {
                  if (disabled) return;
                  onSelectTag(isSelected ? null : tag.id);
                }}
                className={`group pressable focus-ring flex items-center justify-between gap-1.5 rounded-xl border text-left leading-tight transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  compact ? 'rounded-full px-3 py-1.5 text-2xs font-semibold' : 'min-h-[38px] px-3.5 py-2 text-xs font-semibold'
                } ${
                  isSelected
                    ? ACTIVE_CHIP_STYLES[targetType]
                    : `bg-surface-2/70 border-hairline-strong/80 text-on-surface hover:bg-surface-2 hover:border-hairline-strong ${instantSubmit ? INSTANT_HOVER_STYLES[targetType] : ''}`
                }`}
              >
                <span>{tag.label}</span>
                {isSelected ? (
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${ACTIVE_CHECK_STYLES[targetType]}`}
                    aria-hidden="true"
                  />
                ) : instantSubmit ? (
                  <Zap
                    className={`h-3.5 w-3.5 shrink-0 opacity-50 transition-opacity group-hover:opacity-100 ${ACTIVE_CHECK_STYLES[targetType]}`}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            );
          })}
        </div>
      ) : (
        <p className="text-2xs text-on-surface-muted italic">
          Noch keine aktiven Tags für diese Kategorie hinterlegt.
        </p>
      )}
    </div>
  );
};
