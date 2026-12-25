/**
 * Pure helper for displaying per-subject rubric evidence in conference views.
 * Adheres strictly to Invariant 5: rubric criteria are scoped per canonical subject
 * (max 18 items per subject) and positive counts must never be aggregated across subjects.
 */

import type { AssessmentRank } from './pupilItems';

/**
 * The one ladder of rank colours.
 *
 * `badgeBg` doubles as the badge's text and border colour, so `textColor` is
 * exposed separately for callers that colour text without a border. `neutral`
 * marks the undecided state, where nothing has been rated yet — a pending
 * subject must never borrow the lowest rank's red.
 */
export type RankShortLabel = 'M' | 'G' | 'L' | '–';

export interface RankVisuals {
  badgeBg: string;
  barColor: string;
  textColor: string;
  label: AssessmentRank | 'Offen';
  shortLabel: RankShortLabel;
  neutral: boolean;
}

const RANK_VISUALS: Record<
  AssessmentRank,
  { badgeBg: string; barColor: string; shortLabel: Exclude<RankShortLabel, '–'> }
> = {
  Meister: {
    badgeBg: 'bg-amber-400/20 text-amber-300 border-amber-400/40',
    barColor: 'bg-amber-400',
    shortLabel: 'M',
  },
  Geselle: {
    badgeBg: 'bg-blue-500/20 text-blue-300 border-blue-500/40',
    barColor: 'bg-blue-500',
    shortLabel: 'G',
  },
  Lehrling: {
    badgeBg: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
    barColor: 'bg-rose-500',
    shortLabel: 'L',
  },
};

export function getRankVisuals(
  rank: AssessmentRank | null | undefined,
): RankVisuals {
  if (rank && rank in RANK_VISUALS) {
    const { badgeBg, barColor, shortLabel } = RANK_VISUALS[rank];
    return {
      badgeBg,
      barColor,
      textColor: badgeBg.match(/text-\S+/)?.[0] ?? 'text-on-surface-muted',
      label: rank,
      shortLabel,
      neutral: false,
    };
  }
  return {
    badgeBg: 'bg-surface-2/50 text-on-surface-muted border-hairline-strong',
    barColor: 'bg-surface-highest',
    textColor: 'text-on-surface-muted',
    label: 'Offen',
    shortLabel: '–',
    neutral: true,
  };
}

export interface SubjectEvidenceItem {
  subjectCode: string;
  subjectName?: string;
  positiveCount: number;
  totalRated?: number;
  teacherShort?: string;
}
