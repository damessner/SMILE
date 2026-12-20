import React, { useMemo, useState } from 'react';
import { ClipboardList, CheckCircle2, Folder, FolderCheck, Users } from 'lucide-react';
import { isPupilFullySubmitted } from '../../lib/pupilItems';
import {
  Listbox,
  ListboxOption,
  LiveRegion,
  SearchInput,
  SegmentedTabs,
  StatusIndicator,
  formatCountStatus,
} from '../ui';
import type { PupilWithData } from '../../types';
import type { RankInfo } from './helpers';
import type { FolderTab } from './types';

interface PupilSelectorProps {
  folderTab: FolderTab;
  openCount: number;
  submittedCount: number;
  currentList: PupilWithData[];
  selectedPupilId: number;
  isAllSubjectsMode: boolean;
  subjectCodes: string[];
  onSelectFolder: (tab: FolderTab) => void;
  onSelectPupil: (pupilId: number) => void;
  calculateRank: (pupil: PupilWithData) => RankInfo;
  activeSubjectCode?: string;
  isSubjectGrouped?: boolean;
  groupFilterMode?: 'my_pupils' | 'all';
  onToggleGroupFilter?: (mode: 'my_pupils' | 'all') => void;
  myPupilCount?: number;
  totalPupilCount?: number;
}

export const PupilSelector: React.FC<PupilSelectorProps> = ({
  folderTab,
  openCount,
  submittedCount,
  currentList,
  selectedPupilId,
  isAllSubjectsMode,
  subjectCodes,
  onSelectFolder,
  onSelectPupil,
  calculateRank,
  activeSubjectCode,
  isSubjectGrouped,
  groupFilterMode = 'my_pupils',
  onToggleGroupFilter,
  myPupilCount,
  totalPupilCount,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return currentList;
    return currentList.filter((p) => {
      if (p.fullName.toLowerCase().includes(q)) return true;
      const groupName = activeSubjectCode ? p.assignedGroups?.[activeSubjectCode] : undefined;
      return Boolean(groupName && groupName.toLowerCase().includes(q));
    });
  }, [currentList, searchQuery, activeSubjectCode]);

  const filteredPupilIds = useMemo(() => filteredList.map((p) => p.id), [filteredList]);
  const pupilFilterLiveStatus = formatCountStatus(filteredList.length, {
    singular: 'Schüler*in gefunden.',
    plural: 'Schüler*innen gefunden.',
    zero:
      currentList.length > 0
        ? 'Keine Treffer'
        : folderTab === 'offen'
          ? 'Alle Schüler bewertet!'
          : 'Noch keine Einreichungen',
  });

  return (
    <div className="w-full lg:w-80 bg-surface-1 border border-hairline rounded-3xl p-3 sm:p-4 flex flex-col max-h-[44vh] lg:max-h-[86vh] overflow-hidden shadow-lg shrink-0">
      {/* Folder Tabs (Offen vs Bewertet) */}
      <SegmentedTabs<FolderTab>
        mode="toggle"
        variant="custom"
        aria-label="Ordnerauswahl"
        value={folderTab}
        onChange={onSelectFolder}
        className="grid grid-cols-2 gap-1.5 p-1 bg-surface-0/80 rounded-2xl border border-hairline mb-3"
        itemClassName="min-h-[40px] py-2 px-3 rounded-xl font-bold text-sm flex items-center justify-center gap-1.5 transition"
        inactiveItemClassName="text-on-surface-muted hover:text-on-surface"
        items={[
          {
            value: 'offen',
            label: 'Offen',
            icon: <Folder className="w-3.5 h-3.5" aria-hidden="true" />,
            activeClassName: 'bg-(--btn-primary-bg) text-(--btn-primary-fg) shadow-md font-bold',
            badge: (
              <span
                className={`text-2xs px-1.5 py-0.5 rounded-full font-bold ${
                  folderTab === 'offen'
                    ? 'bg-surface-0/20 text-(--btn-primary-fg)'
                    : 'bg-surface-2 text-on-surface-muted'
                }`}
              >
                {openCount}
              </span>
            ),
          },
          {
            value: 'bewertet',
            label: 'Bewertet',
            icon: <FolderCheck className="w-3.5 h-3.5" aria-hidden="true" />,
            activeClassName: 'bg-(--btn-success-bg) text-(--btn-success-fg) shadow-md font-bold',
            badge: (
              <span
                className={`text-2xs px-1.5 py-0.5 rounded-full font-bold ${
                  folderTab === 'bewertet'
                    ? 'bg-surface-0/20 text-(--btn-success-fg)'
                    : 'bg-surface-2 text-on-surface-muted'
                }`}
              >
                {submittedCount}
              </span>
            ),
          },
        ]}
      />

      {/* Subject Group Filter (Meine Schüler vs Ganze Klasse) when subject is split */}
      {isSubjectGrouped &&
        totalPupilCount &&
        myPupilCount !== undefined &&
        myPupilCount < totalPupilCount && (
          <SegmentedTabs<'my_pupils' | 'all'>
            mode="toggle"
            variant="custom"
            aria-label="Schülergruppe filtern"
            value={groupFilterMode}
            onChange={(mode) => onToggleGroupFilter?.(mode)}
            className="grid grid-cols-2 gap-1 p-1 bg-surface-0/80 rounded-2xl border border-hairline mb-2.5"
            itemClassName="min-h-[40px] py-1.5 px-2 rounded-xl font-bold text-sm flex items-center justify-center gap-1.5 transition"
            activeItemClassName="bg-(--btn-info-bg) text-(--btn-info-fg) shadow-md font-bold"
            inactiveItemClassName="text-on-surface-muted hover:text-on-surface"
            items={[
              {
                value: 'my_pupils',
                label: 'Meine Schüler',
                icon: <Users className="w-3.5 h-3.5" aria-hidden="true" />,
                badge: (
                  <span
                    className={`text-2xs px-1.5 py-0.5 rounded-full font-bold ${
                      groupFilterMode === 'my_pupils'
                        ? 'bg-surface-0/20 text-on-accent'
                        : 'bg-surface-2 text-on-surface-muted'
                    }`}
                  >
                    {myPupilCount}
                  </span>
                ),
              },
              {
                value: 'all',
                label: 'Ganze Klasse',
                badge: (
                  <span
                    className={`text-2xs px-1.5 py-0.5 rounded-full font-bold ${
                      groupFilterMode === 'all'
                        ? 'bg-surface-0/20 text-on-accent'
                        : 'bg-surface-2 text-on-surface-muted'
                    }`}
                  >
                    {totalPupilCount}
                  </span>
                ),
              },
            ]}
          />
        )}

      {/* Quick Pupil Filter */}
      {currentList.length > 0 && (
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder="Schüler*in filtern..."
          aria-label="Schüler*in filtern"
          clearLabel="Filter zurücksetzen"
          className="relative mb-2.5"
          iconClassName="w-3.5 h-3.5 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
          inputClassName="field w-full pl-8 pr-8 py-2 rounded-xl bg-surface-0/80 text-sm focus:border-amber-400"
          clearButtonClassName="pressable focus-ring inline-flex items-center justify-center transition bg-transparent hover:bg-(--btn-ghost-bg-hover) border border-transparent min-h-6 min-w-6 p-1 rounded-md absolute right-2 top-1/2 -translate-y-1/2 text-on-surface-muted hover:text-on-surface"
        />
      )}

      <LiveRegion visuallyHidden debounceMs={200} announceOnMount={false}>
        {pupilFilterLiveStatus}
      </LiveRegion>

      {/* Pupil List according to active folder */}
      <Listbox
        aria-label="Schülerauswahl"
        value={selectedPupilId}
        options={filteredPupilIds}
        onSelect={onSelectPupil}
        className="flex-1 overflow-y-auto space-y-1.5 pr-1"
      >
        {filteredList.length === 0 ? (
          <div className="py-12 text-center text-on-surface-muted text-sm px-2">
            {currentList.length > 0 ? (
              <div>
                <strong className="text-on-surface block mb-1">Keine Treffer</strong>
                <span>
                  Keine Schüler*innen passen zum Filter &bdquo;{searchQuery.trim()}&ldquo;.
                </span>
              </div>
            ) : folderTab === 'offen' ? (
              <div>
                <span className="text-2xl block mb-2">🎉</span>
                <strong className="text-on-surface block mb-1">Alle Schüler bewertet!</strong>
                <span>
                  Alle Schüler dieser Klasse wurden bereits eingereicht. Sie finden diese im Ordner
                  &bdquo;Bewertet&ldquo;.
                </span>
              </div>
            ) : (
              <div>
                <ClipboardList
                  className="w-8 h-8 block mb-2 mx-auto opacity-60"
                  aria-hidden="true"
                />
                <strong className="text-on-surface block mb-1">Noch keine Einreichungen</strong>
                <span>
                  Bewerten Sie einen Schüler und klicken Sie auf &bdquo;Ranking einreichen&ldquo;.
                </span>
              </div>
            )}
          </div>
        ) : (
          filteredList.map((p) => {
            const isSelected = p.id === selectedPupilId;
            const pRank = calculateRank(p);
            const pDone = isPupilFullySubmitted(p.evaluations, subjectCodes);

            return (
              <ListboxOption
                key={p.id}
                value={p.id}
                className={`w-full p-3 rounded-2xl flex items-center justify-between text-left transition min-h-[48px] ${
                  isSelected
                    ? folderTab === 'offen'
                      ? 'bg-amber-500/15 border border-amber-500/40 text-on-surface'
                      : 'bg-emerald-500/15 border border-emerald-500/40 text-on-surface'
                    : 'bg-surface-2/40 hover:bg-surface-2/80 border border-hairline text-on-surface-variant'
                }`}
              >
                <div className="min-w-0 pr-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-sm truncate block leading-tight">
                      {p.fullName}
                    </span>
                    {pDone && (
                      <StatusIndicator
                        tone="success"
                        icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                        label="Vollständig eingereicht"
                        labelVisibility="sr-only"
                        title="Vollständig eingereicht"
                      />
                    )}
                  </div>
                  <div className="flex items-center flex-wrap gap-1.5 mt-1">
                    {activeSubjectCode && p.assignedGroups?.[activeSubjectCode] && (
                      <span className="text-2xs px-1.5 py-0.5 rounded bg-sky-950/60 border border-sky-800/60 text-info font-mono">
                        {p.assignedGroups[activeSubjectCode]}
                      </span>
                    )}
                    {p.greenCardCount > 0 && (
                      <StatusIndicator
                        tone="success"
                        symbol="★"
                        count={p.greenCardCount}
                        label={`${p.greenCardCount} ${p.greenCardCount === 1 ? 'Grüne Karte' : 'Grüne Karten'}`}
                        labelVisibility="sr-only"
                        title={`${p.greenCardCount} ${p.greenCardCount === 1 ? 'Grüne Karte' : 'Grüne Karten'}`}
                        className="text-2xs font-bold"
                      />
                    )}
                    {p.yellowCardCount > 0 && (
                      <StatusIndicator
                        tone="caution"
                        symbol="▲"
                        count={p.yellowCardCount}
                        label={`${p.yellowCardCount} ${p.yellowCardCount === 1 ? 'Gelbe Karte' : 'Gelbe Karten'}`}
                        labelVisibility="sr-only"
                        title={`${p.yellowCardCount} ${p.yellowCardCount === 1 ? 'Gelbe Karte' : 'Gelbe Karten'}`}
                        className="text-2xs font-bold"
                      />
                    )}
                  </div>
                </div>

                {!isAllSubjectsMode && (
                  <span
                    className={`px-2 py-0.5 rounded-lg text-2xs font-bold uppercase tracking-wider border shrink-0 ${pRank.color}`}
                  >
                    {pRank.rank ?? 'Ausstehend'}
                  </span>
                )}
              </ListboxOption>
            );
          })
        )}
      </Listbox>
    </div>
  );
};
