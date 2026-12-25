import React from 'react';
import { Trophy, Crown, Star, CheckCircle2, AlertTriangle, ShieldAlert } from 'lucide-react';
import { BehaviorStage, PupilStageResult } from '../types';
import { Chip } from './ui/Chip';

interface BehaviorPyramidProps {
  stages: BehaviorStage[];
  calculation?: PupilStageResult | null;
  onSelectStage?: (stage: BehaviorStage) => void;
  selectedStageLevel?: number | null;
}

export const BehaviorPyramid: React.FC<BehaviorPyramidProps> = ({
  stages,
  calculation,
  onSelectStage,
  selectedStageLevel,
}) => {
  // Group stages
  const greenStages = stages.filter((s) => s.type === 'green').sort((a, b) => b.level - a.level); // +10 to +1
  const neutralStage = stages.find((s) => s.type === 'neutral') || {
    level: 0,
    title: 'Regulärer Schulalltag (Neutrale Basis)',
    type: 'neutral' as const,
    description: 'Zuverlässiges, unauffälliges Regelverhalten im Unterrichtsalltag.',
    thresholdLabel: 'Regulärer Status',
    defaultGrade: 'Gut' as const,
  };
  const redStages = stages.filter((s) => s.type === 'red').sort((a, b) => b.level - a.level); // -1 to -10

  const activeCurrent = calculation?.currentStage ?? 0;
  const activePositive = calculation?.positiveStage ?? 0;
  const activeConsequence = calculation?.consequenceStage ?? 0;

  // Calculate width percentage for diamond / pyramid shape
  // Middle (0) is 100%. Extreme tips (+10 and -10) taper down to 42%.
  const getWidthPercent = (level: number) => {
    const abs = Math.abs(level);
    // 0 -> 100%, 10 -> 42%
    return Math.max(40, Math.round(100 - abs * 5.8));
  };

  // Get background and border colors for green steps
  const getGreenStyles = (level: number, isActive: boolean, isSelected: boolean) => {
    if (isSelected) {
      return 'bg-emerald-600/90 text-white border-emerald-300 ring-2 ring-emerald-400 shadow-lg shadow-emerald-950/50 scale-[1.02]';
    }
    if (isActive) {
      return 'bg-linear-to-r from-emerald-600 to-teal-500 text-white border-emerald-300 ring-2 ring-emerald-400 ring-offset-2 ring-offset-surface-0 shadow-md shadow-emerald-500/30 animate-pulse';
    }
    switch (level) {
      case 10:
        return 'bg-pyramid-pos-10 text-positive border-emerald-600/70 hover:bg-pyramid-pos-10-hover';
      case 9:
        return 'bg-pyramid-pos-9 text-positive border-emerald-600/60 hover:bg-pyramid-pos-9-hover';
      case 8:
        return 'bg-pyramid-pos-8 text-positive border-emerald-700/60 hover:bg-pyramid-pos-8-hover';
      case 7:
        return 'bg-pyramid-pos-7 text-positive border-emerald-700/50 hover:bg-pyramid-pos-7-hover';
      case 6:
        return 'bg-pyramid-pos-6 text-positive border-emerald-700/40 hover:bg-pyramid-pos-6-hover';
      case 5:
        return 'bg-pyramid-pos-5 text-positive border-emerald-700/40 hover:bg-pyramid-pos-5-hover';
      case 4:
        return 'bg-pyramid-pos-4 text-positive border-emerald-800/50 hover:bg-pyramid-pos-4-hover';
      case 3:
        return 'bg-pyramid-pos-3 text-positive border-emerald-800/40 hover:bg-pyramid-pos-3-hover';
      case 2:
        return 'bg-pyramid-pos-2 text-positive border-emerald-800/35 hover:bg-pyramid-pos-2-hover';
      case 1:
      default:
        return 'bg-pyramid-pos-1 text-positive border-emerald-800/30 hover:bg-pyramid-pos-1-hover';
    }
  };

  // Get background and border colors for red steps
  const getRedStyles = (level: number, isActive: boolean, isSelected: boolean) => {
    if (isSelected) {
      return 'bg-rose-700/90 text-white border-rose-300 ring-2 ring-rose-400 shadow-lg shadow-rose-950/50 scale-[1.02]';
    }
    if (isActive) {
      return 'bg-linear-to-r from-rose-700 to-red-600 text-white border-rose-300 ring-2 ring-rose-400 ring-offset-2 ring-offset-surface-0 shadow-md shadow-rose-500/30 animate-pulse';
    }
    switch (level) {
      case -1:
        return 'bg-pyramid-neg-1 text-caution border-amber-800/40 hover:bg-pyramid-neg-1-hover';
      case -2:
        return 'bg-pyramid-neg-2 text-caution border-amber-800/50 hover:bg-pyramid-neg-2-hover';
      case -3:
        return 'bg-pyramid-neg-3 text-warning border-orange-800/50 hover:bg-pyramid-neg-3-hover';
      case -4:
        return 'bg-pyramid-neg-4 text-warning border-orange-700/60 hover:bg-pyramid-neg-4-hover';
      case -5:
        return 'bg-pyramid-neg-5 text-critical border-rose-800/50 hover:bg-pyramid-neg-5-hover';
      case -6:
        return 'bg-pyramid-neg-6 text-critical border-rose-800/60 hover:bg-pyramid-neg-6-hover';
      case -7:
        return 'bg-pyramid-neg-7 text-critical border-rose-700/70 hover:bg-pyramid-neg-7-hover';
      case -8:
        return 'bg-pyramid-neg-8 text-critical border-rose-700/80 hover:bg-pyramid-neg-8-hover';
      case -9:
        return 'bg-pyramid-neg-9 text-critical border-red-600/85 hover:bg-pyramid-neg-9-hover';
      case -10:
      default:
        return 'bg-pyramid-neg-10 text-critical border-red-500 hover:bg-pyramid-neg-10-hover';
    }
  };

  const currentGrade = calculation?.behaviorGrade ?? 'Gut';

  const gradeBrackets = [
    {
      grade: 'Sehr gut' as const,
      displayLabel: 'Sehr gut',
      range: '+2 bis +10',
      description: 'Vorbildliches Verhalten und Engagement',
      sizeClass: 'flex-1',
      activeClass: 'bg-emerald-500/20 text-positive border-emerald-500/40 font-bold shadow-sm',
      inactiveClass: 'bg-surface-1 text-on-surface-muted border-hairline/80 hover:text-positive',
      Icon: Crown,
    },
    {
      grade: 'Gut' as const,
      displayLabel: 'Gut',
      range: '+1 bis -1',
      description: 'Zuverlässiges Regelverhalten',
      sizeClass: 'h-24 md:h-28',
      activeClass: 'bg-sky-500/20 text-info border-sky-500/40 font-bold shadow-sm',
      inactiveClass: 'bg-surface-1 text-on-surface-muted border-hairline/80 hover:text-info',
      Icon: Star,
    },
    {
      grade: 'Zufriedenstellend' as const,
      displayLabel: 'Zufrieden\u00ADstellend',
      range: '-2 bis -4',
      description: 'Wiederholte Regelverstöße / Mitteilungsheft',
      sizeClass: 'h-24 md:h-28',
      activeClass: 'bg-amber-500/20 text-caution border-amber-500/40 font-bold shadow-sm',
      inactiveClass: 'bg-surface-1 text-on-surface-muted border-hairline/80 hover:text-caution',
      Icon: AlertTriangle,
    },
    {
      grade: 'Wenig zufriedenstellend' as const,
      displayLabel: 'Wenig zufrieden\u00ADstellend',
      range: '-5 bis -10',
      description: 'Schwerwiegende Verstöße, Time-Outs, Direktion',
      sizeClass: 'flex-1',
      activeClass: 'bg-rose-500/25 text-critical border-rose-500/45 font-bold shadow-sm',
      inactiveClass: 'bg-surface-1 text-on-surface-muted border-hairline/80 hover:text-critical',
      Icon: ShieldAlert,
    },
  ];

  return (
    <div className="w-full flex flex-col items-center select-none">
      {/* Legend & Current Grade Highlight Banner */}
      <div className="w-full max-w-4xl mb-4 bg-surface-1/90 border border-hairline rounded-2xl p-3.5 shadow-md flex flex-wrap items-center justify-between gap-3 text-sm">
        <div className="flex items-center gap-3">
          <span className="text-on-surface-muted font-bold uppercase tracking-wider text-2xs">
            Verhaltensbeurteilung:
          </span>
          <span
            className={`px-3 py-1 rounded-xl font-bold text-sm flex items-center gap-1.5 shadow-sm ${
              currentGrade === 'Sehr gut'
                ? 'bg-emerald-500/20 text-positive border border-emerald-400/40 ring-1 ring-emerald-400/30'
                : currentGrade === 'Gut'
                  ? 'bg-sky-500/20 text-info border border-sky-400/40'
                  : currentGrade === 'Zufriedenstellend'
                    ? 'bg-amber-500/20 text-caution border border-amber-400/40'
                    : 'bg-rose-500/20 text-critical border border-rose-400/40 ring-1 ring-rose-400/30'
            }`}
          >
            {currentGrade === 'Sehr gut' ? (
              <Crown className="w-3.5 h-3.5" aria-hidden="true" />
            ) : currentGrade === 'Gut' ? (
              <Star className="w-3.5 h-3.5" aria-hidden="true" />
            ) : currentGrade === 'Zufriedenstellend' ? (
              <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>Verhaltensnote: {currentGrade}</span>
          </span>
        </div>

        {calculation?.stats && (
          <div className="flex items-center gap-2">
            <Chip tone="green" title="Grüne Karten gesamt">
              🟢 {calculation.stats.greenCount} Grün
            </Chip>
            <Chip tone="amber" title="Gelbe Karten gesamt">
              🟡 {calculation.stats.yellowCount} Gelb
            </Chip>
            <Chip tone="rose" title="Rote Karten gesamt">
              🔴 {calculation.stats.redCount} Rot
            </Chip>
            <Chip tone="purple" title="Time-Out Einsätze">
              ⏱️ {calculation.stats.timeoutCount} Time-Out
            </Chip>
          </div>
        )}
      </div>

      {/* Main Container: Left Scale (Verhaltensnote) + Diamond Pyramid */}
      <div className="w-full max-w-4xl flex items-stretch gap-2 md:gap-4">
        {/* Left Vertical Scale: Verhaltensnote bracket */}
        <ul
          aria-label="Verhaltensnoten-Skala"
          className="w-16 md:w-28 flex flex-col justify-between gap-1.5 py-1 text-2xs font-bold list-none m-0 p-0"
        >
          {gradeBrackets.map((bracket) => {
            const isActive = currentGrade === bracket.grade;
            const Icon = bracket.Icon;
            return (
              <li
                key={bracket.grade}
                aria-current={isActive ? 'true' : undefined}
                className={`${bracket.sizeClass} rounded-xl p-1.5 flex flex-col items-center justify-center text-center transition border ${
                  isActive ? bracket.activeClass : bracket.inactiveClass
                }`}
                title={`${bracket.grade}: ${bracket.description} (${bracket.range})`}
              >
                <Icon className="w-4 h-4 mb-0.5 shrink-0" aria-hidden="true" />
                <span className="leading-tight break-words max-w-full">{bracket.displayLabel}</span>
                <span className="text-2xs font-normal leading-tight tabular mt-0.5">
                  {bracket.range}
                </span>
                <span className="sr-only"> — {bracket.description}</span>
                {isActive && (
                  <span className="mt-1 inline-flex items-center gap-0.5 rounded px-1 py-0.5 border border-current text-2xs leading-none font-bold">
                    <CheckCircle2 className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                    <span>Aktiv</span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>

        {/* Center: Stepped Double Pyramid (Diamond / Rautenform) */}
        <div className="flex-1 flex flex-col items-center justify-center space-y-1 py-1">
          {/* Top Half: Green Stages (+10 down to +1) */}
          {greenStages.map((stage) => {
            const width = getWidthPercent(stage.level);
            const isDominant = activeCurrent === stage.level;
            const isReached = activePositive === stage.level;
            const isSelected = selectedStageLevel === stage.level;
            const styles = getGreenStyles(stage.level, isDominant || isReached, isSelected);

            return (
              <button
                key={stage.level}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectStage?.(stage)}
                style={{ '--meter-value': `${width}%` } as React.CSSProperties}
                className={`bar-w group relative h-9 px-3 rounded-lg border text-sm font-semibold flex items-center justify-between transition-all duration-150 ${styles}`}
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="w-5 h-5 rounded-full bg-emerald-500/20 text-positive border border-emerald-400/30 flex items-center justify-center text-2xs font-bold shrink-0">
                    +{stage.level}
                  </span>
                  <span className="truncate">{stage.title}</span>
                  {stage.level === 10 && (
                    <Trophy className="w-3.5 h-3.5 text-caution shrink-0" aria-hidden="true" />
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 text-2xs">
                  <span className="hidden sm:inline text-2xs text-positive">
                    {stage.thresholdLabel}
                  </span>
                  {isDominant && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-400 text-on-accent font-bold text-2xs flex items-center gap-0.5 shadow-sm">
                      <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" /> Aktuell
                    </span>
                  )}
                  {isReached && !isDominant && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-400 text-on-accent font-bold text-2xs flex items-center gap-0.5 shadow-sm">
                      <CheckCircle2 className="w-2.5 h-2.5" aria-hidden="true" /> Erreicht
                    </span>
                  )}
                </div>
              </button>
            );
          })}

          {/* Neutral Baseline (0) */}
          <button
            type="button"
            aria-pressed={selectedStageLevel === 0}
            onClick={() => onSelectStage?.(neutralStage)}
            style={{ '--meter-value': '100%' } as React.CSSProperties}
            className={`bar-w h-9 px-3 rounded-lg border text-sm font-semibold flex items-center justify-between transition-all duration-150 ${
              selectedStageLevel === 0
                ? 'bg-surface-3 text-on-surface border-on-surface-muted ring-2 ring-on-surface-muted'
                : activeCurrent === 0
                  ? 'bg-surface-2 text-on-surface border-hairline-strong ring-1 ring-on-surface-muted shadow-sm'
                  : 'bg-surface-0/70 text-on-surface-muted border-hairline hover:bg-surface-2/50'
            }`}
          >
            <div className="flex items-center gap-2 truncate">
              <span className="w-5 h-5 rounded-full bg-surface-2 text-on-surface-variant border border-hairline-strong flex items-center justify-center text-2xs font-bold shrink-0">
                0
              </span>
              <span className="font-bold text-on-surface-variant">{neutralStage.title}</span>
            </div>
            <div className="flex items-center gap-1 text-2xs text-on-surface-muted">
              <span className="hidden sm:inline">Normalitätsbereich</span>
              {activeCurrent === 0 && (
                <span className="px-1.5 py-0.5 rounded bg-sky-400 text-on-accent font-bold text-2xs">
                  Aktuelle Basis
                </span>
              )}
            </div>
          </button>

          {/* Bottom Half: Red Stages (-1 down to -10) */}
          {redStages.map((stage) => {
            const width = getWidthPercent(stage.level);
            const isDominant = activeCurrent === stage.level;
            const isReached = activeConsequence === stage.level;
            const isSelected = selectedStageLevel === stage.level;
            const styles = getRedStyles(stage.level, isDominant || isReached, isSelected);

            return (
              <button
                key={stage.level}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectStage?.(stage)}
                style={{ '--meter-value': `${width}%` } as React.CSSProperties}
                className={`bar-w group relative h-9 px-3 rounded-lg border text-sm font-semibold flex items-center justify-between transition-all duration-150 ${styles}`}
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="w-5 h-5 rounded-full bg-rose-500/20 text-critical border border-rose-400/30 flex items-center justify-center text-2xs font-bold shrink-0">
                    {stage.level}
                  </span>
                  <span className="truncate">{stage.title}</span>
                  {stage.level <= -7 && (
                    <ShieldAlert
                      className="w-3.5 h-3.5 text-critical shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 text-2xs">
                  <span className="hidden sm:inline text-2xs text-critical">
                    {stage.thresholdLabel}
                  </span>
                  {isDominant && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500 text-white font-bold text-2xs flex items-center gap-0.5 shadow-sm animate-pulse">
                      <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" /> Aktive Mahnung
                    </span>
                  )}
                  {isReached && !isDominant && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-400 text-on-accent font-bold text-2xs flex items-center gap-0.5 shadow-sm">
                      <AlertTriangle className="w-2.5 h-2.5" aria-hidden="true" /> Erreicht
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
