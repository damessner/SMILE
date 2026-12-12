import React from 'react';
import { Tag } from 'lucide-react';
import type { BehaviorTagTargetType } from '../types';

const BADGE_STYLES: Record<BehaviorTagTargetType, string> = {
  green: 'bg-emerald-500/15 border-emerald-500/35 text-positive',
  yellow: 'bg-amber-500/15 border-amber-500/35 text-caution',
  red: 'bg-rose-500/15 border-rose-500/35 text-critical',
  timeout: 'bg-orange-500/15 border-orange-500/35 text-warning',
  cooldown: 'bg-sky-500/15 border-sky-500/35 text-info',
  stage_action: 'bg-amber-500/15 border-amber-500/35 text-caution',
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
