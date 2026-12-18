import React from 'react';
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

/**
 * Shared lesson-slot / retroactive selector used across card modals and CardDrawer.
 * Auto-expands outside active bell hours (breaks, after school, weekends) so
 * cards and WebUntis entries can still be bound to the intended lesson.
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
  return (
    <div className="mb-4 rounded-2xl border border-hairline-strong bg-surface-0/40 p-3 space-y-2.5">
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
          Derzeit läuft keine Unterrichtsstunde — bitte passende Stunde für die Zuordnung wählen:
        </p>
      )}
      {enabled && (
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
              onChange={(e) => onDateChange(e.target.value)}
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
              onChange={(e) => onPeriodChange(Number(e.target.value))}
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
      )}
      {enabled && (
        <p className="text-2xs leading-relaxed text-on-surface-muted">
          Auswahl für heute oder die letzten {RETROACTIVE_TIMEOUT_DAYS} Schultage.
        </p>
      )}
    </div>
  );
};
