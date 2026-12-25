import React, { useState } from 'react';
import { Clock } from 'lucide-react';
import { FormField } from '../ui';
import {
  RETROACTIVE_TIMEOUT_DAYS,
  earliestRetroactiveDateKey,
  localDateKey,
} from './dateHelpers';

interface LessonSlotFieldsProps {
  enabled: boolean;
  onEnabledChange: (enabled: boolean) => void;
  date: string;
  onDateChange: (date: string) => void;
  period: number;
  onPeriodChange: (period: number) => void;
  outsideActiveLesson: boolean;
}

function formatSlotDateLabel(dateKey: string): string {
  const today = localDateKey();
  if (dateKey === today) return 'Heute';
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (dateKey === localDateKey(yesterday)) return 'Gestern';
  const parts = dateKey.split('-');
  if (parts.length === 3) {
    return `${parts[2]}.${parts[1]}.`;
  }
  return dateKey;
}

/**
 * Shared lesson-slot / retroactive selector used across card modals.
 * Renders a compact one-line summary row displaying the smart default slot and
 * expands date and period pickers only when the teacher taps "Ändern".
 */
export const LessonSlotFields: React.FC<LessonSlotFieldsProps> = ({
  enabled,
  onEnabledChange,
  date,
  onDateChange,
  period,
  onPeriodChange,
  outsideActiveLesson,
}) => {
  const [expanded, setExpanded] = useState(false);

  const dateLabel = formatSlotDateLabel(date);
  const summaryText = enabled
    ? `Stunde: ${dateLabel}, ${period}. Stunde${outsideActiveLesson ? ' (Standard)' : ''}`
    : `Stunde: ${dateLabel}, ${period}. Stunde (Standard)`;

  return (
    <div className="mb-4 rounded-xl border border-hairline-strong bg-surface-0/40 px-3 py-2 space-y-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0 text-on-surface-variant">
          <Clock className="h-3.5 w-3.5 shrink-0 text-on-surface-muted" aria-hidden="true" />
          <span className="truncate font-medium">{summaryText}</span>
        </div>
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="focus-ring shrink-0 min-h-6 rounded-lg px-2 py-1 text-xs font-semibold text-accent transition hover:text-on-surface"
        >
          {expanded ? 'Fertig' : 'Ändern'}
        </button>
      </div>

      {expanded && (
        <div className="space-y-2.5 border-t border-hairline/70 pt-2.5">
          <label className="flex items-center gap-2 text-xs font-bold text-on-surface cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => onEnabledChange(e.target.checked)}
              className="h-4 w-4 accent-amber-500"
            />
            <span>Stunde / Nachtrag zuordnen (z. B. Pause oder spätere Vergabe)</span>
          </label>
          {outsideActiveLesson && enabled && (
            <p className="text-2xs leading-relaxed text-caution">
              Derzeit läuft keine Unterrichtsstunde — vorgeschlagene Stunde wird automatisch verwendet:
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <FormField
              label="Datum"
              labelClassName="mb-1 block text-2xs font-bold uppercase text-on-surface-muted"
              className=""
            >
              <input
                type="date"
                value={date}
                min={earliestRetroactiveDateKey()}
                max={localDateKey()}
                onChange={(e) => {
                  if (!enabled) onEnabledChange(true);
                  onDateChange(e.target.value);
                }}
                className="field min-h-[40px] w-full rounded-xl bg-surface-0 px-2 text-sm focus:border-amber-400"
              />
            </FormField>
            <FormField
              label="Schulstunde"
              labelClassName="mb-1 block text-2xs font-bold uppercase text-on-surface-muted"
              className=""
            >
              <select
                value={period}
                onChange={(e) => {
                  if (!enabled) onEnabledChange(true);
                  onPeriodChange(Number(e.target.value));
                }}
                className="field min-h-[40px] w-full rounded-xl bg-surface-0 px-2 text-sm focus:border-amber-400"
              >
                {Array.from({ length: 10 }, (_, idx) => idx + 1).map((p) => (
                  <option key={p} value={p}>
                    {p}. Stunde
                  </option>
                ))}
              </select>
            </FormField>
          </div>
          <p className="text-2xs leading-relaxed text-on-surface-muted">
            Auswahl für heute oder die letzten {RETROACTIVE_TIMEOUT_DAYS} Schultage.
          </p>
        </div>
      )}
    </div>
  );
};
