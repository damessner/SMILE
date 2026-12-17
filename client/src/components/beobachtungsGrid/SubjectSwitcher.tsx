import React, { useId } from 'react';
import { BookOpen, Sparkles } from 'lucide-react';
import { ToggleGroup } from '../ui';
import type { GridSubject } from './types';

interface SubjectSwitcherProps {
  mySubjects: GridSubject[];
  isAllSubjectsMode: boolean;
  activeSubjectCode: string;
  onSelectSubject: (code: string) => void;
}

export const SubjectSwitcher: React.FC<SubjectSwitcherProps> = ({
  mySubjects,
  isAllSubjectsMode,
  activeSubjectCode,
  onSelectSubject,
}) => {
  const labelId = useId();
  const activeValue = isAllSubjectsMode ? '__ALL__' : activeSubjectCode;

  return (
    /* Multi-Subject Segmented Switcher Bar (Direct Quick-Switch) */
    <div className="flex items-center gap-1.5 p-1.5 bg-surface-0/80 rounded-2xl border border-hairline shrink-0 mb-3 shadow-sm overflow-x-auto no-scrollbar">
      <span
        id={labelId}
        className="text-2xs font-bold text-on-surface-muted px-2 flex items-center gap-1.5 shrink-0"
      >
        <BookOpen className="w-3.5 h-3.5 text-caution" aria-hidden="true" />
        <span>Fachauswahl:</span>
      </span>
      <ToggleGroup<string>
        aria-labelledby={labelId}
        value={activeValue}
        onChange={onSelectSubject}
        className="flex items-center gap-1.5"
        itemClassName="px-3 py-1.5 rounded-xl font-bold text-sm flex items-center gap-1.5 transition active:scale-95 shrink-0"
        inactiveItemClassName="bg-surface-1 hover:bg-surface-2 text-on-surface-variant hover:text-on-surface border border-hairline"
        items={[
          {
            value: '__ALL__',
            icon: <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />,
            label: `🌟 Gesamt (alle ${mySubjects.length} Fächer)`,
            activeClassName: 'bg-accent text-on-accent shadow-md font-extrabold ring-1 ring-accent',
          },
          ...mySubjects.map((s) => {
            const isActive = !isAllSubjectsMode && activeSubjectCode === s.code;
            return {
              value: s.code,
              activeClassName: s.isCoreSmile
                ? 'bg-amber-400 text-on-accent shadow-md font-extrabold ring-1 ring-amber-300'
                : 'bg-sky-400 text-on-accent shadow-md font-extrabold ring-1 ring-sky-300',
              content: (
                <>
                  <span>{s.code}</span>
                  <span className="text-2xs opacity-80 font-normal">({s.name})</span>
                  {typeof s.hours === 'number' && s.hours > 0 && (
                    <span
                      className={`text-2xs px-1.5 py-0.5 rounded font-mono font-bold ${
                        isActive
                          ? 'bg-surface-0/20 text-on-accent'
                          : 'bg-surface-2 text-on-surface-muted'
                      }`}
                    >
                      {s.hours}h
                    </span>
                  )}
                </>
              ),
            };
          }),
        ]}
      />
    </div>
  );
};
