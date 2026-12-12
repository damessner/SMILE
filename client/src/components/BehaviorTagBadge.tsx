import React from 'react';
import { Tag } from 'lucide-react';
import type { BehaviorTagTargetType } from '../types';

const BADGE_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300',
  yellow: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
  red: 'bg-rose-500/15 border-rose-500/35 text-rose-300',
  timeout: 'bg-orange-500/15 border-orange-500/35 text-orange-300',
  cooldown: 'bg-sky-500/15 border-sky-500/35 text-sky-300',
  stage_action: 'bg-amber-500/15 border-amber-500/35 text-amber-300',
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
