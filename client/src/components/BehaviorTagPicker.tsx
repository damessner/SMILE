import React from 'react';
import { Check, Settings2, Tag } from 'lucide-react';
import type { BehaviorTag, BehaviorTagTargetType } from '../types';

export const BEHAVIOR_TAG_TARGET_LABELS: Record<BehaviorTagTargetType, string> = {
  green: 'Grüne Karte',
  yellow: 'Gelbe Karte',
  red: 'Rote Karte',
  timeout: 'Time-Out',
  cooldown: 'Cool-Down',
  stage_action: 'Stufenmaßnahme',
};

const ACTIVE_CHIP_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/20 border-emerald-400 text-emerald-200 shadow-sm',
  yellow: 'bg-amber-500/20 border-amber-400 text-amber-200 shadow-sm',
  red: 'bg-rose-500/20 border-rose-400 text-rose-200 shadow-sm',
  timeout: 'bg-orange-500/20 border-orange-400 text-orange-200 shadow-sm',
  cooldown: 'bg-sky-500/20 border-sky-400 text-sky-200 shadow-sm',
  stage_action: 'bg-amber-500/20 border-amber-400 text-amber-200 shadow-sm',
};

const ACTIVE_CHECK_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'text-emerald-300',
  yellow: 'text-amber-300',
  red: 'text-rose-300',
  timeout: 'text-orange-300',
  cooldown: 'text-sky-300',
  stage_action: 'text-amber-300',
};

const BADGE_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
  yellow: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
  red: 'bg-rose-500/15 border-rose-500/35 text-rose-300',
  timeout: 'bg-orange-500/15 border-orange-500/35 text-orange-300',
  cooldown: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
  stage_action: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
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
}

/**
 * School-wide preset behavior tag selector rendered above optional/mandatory note fields.
 * Follows the approved Stitch mockup: uppercase label + optional "Verwalten" link,
 * 2-column grid of pill-style chips with active tint and trailing check icon.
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
        {canManage && onManageTags && (
          <button
            type="button"
            onClick={onManageTags}
            className="focus-ring inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-2xs font-semibold text-on-surface-muted transition hover:text-on-surface"
          >
            <Settings2 className="h-3 w-3" aria-hidden="true" />
            <span>Verwalten</span>
          </button>
        )}
      </div>

      {filtered.length > 0 ? (
        <fieldset
          aria-label={label}
          className={`border-0 p-0 m-0 ${compact ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-2'}`}
        >
          {filtered.map((tag) => {
            const isSelected = selectedTagId === tag.id;
            return (
              <button
                key={tag.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectTag(isSelected ? null : tag.id)}
                className={`pressable focus-ring flex items-center justify-between gap-1.5 rounded-full border text-left leading-tight transition ${
                  compact
                    ? 'px-3 py-1.5 text-2xs font-semibold'
                    : 'min-h-[38px] px-3.5 py-2 text-xs font-semibold'
                } ${
                  isSelected
                    ? ACTIVE_CHIP_STYLES[targetType]
                    : 'bg-surface-2/70 border-hairline-strong/80 text-on-surface hover:bg-surface-2 hover:border-hairline-strong'
                }`}
              >
                <span>{tag.label}</span>
                {isSelected && (
                  <Check
                    className={`h-3.5 w-3.5 shrink-0 ${ACTIVE_CHECK_STYLES[targetType]}`}
                    aria-hidden="true"
                  />
                )}
              </button>
            );
          })}
        </fieldset>
      ) : (
        <p className="text-2xs text-on-surface-muted italic">
          Noch keine aktiven Tags für diese Kategorie hinterlegt.
        </p>
      )}
    </div>
  );
};

export interface BehaviorTagBadgeProps {
  label?: string | null;
  targetType?: BehaviorTagTargetType;
  className?: string;
}

/** Compact pill badge displaying an attached school-wide behavior tag in history views. */
export const BehaviorTagBadge: React.FC<BehaviorTagBadgeProps> = ({
  label,
  targetType = 'green',
  className = '',
}) => {
  if (!label) return null;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-2xs font-bold leading-tight ${BADGE_STYLES[targetType]} ${className}`}
    >
      <Tag className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
};
