import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  CheckCircle2,
  AlertCircle,
  Users,
  Calendar,
  Check,
  RotateCcw,
  Sparkles,
  ChevronLeft,
  ChevronRight,
  Clock,
  ShieldAlert,
  LayoutGrid,
  Maximize2,
  FileText,
} from 'lucide-react';
import {
  type ConferencePupilSummary,
  type ConferenceRank,
  type ConferenceTeacherVote,
  SchoolClass,
  User,
} from '../types';
import { getConferenceSummary, voteConference, voteAllConference } from '../services/api';
import { describeParticipation } from '../lib/conferenceParticipation';
import { useConfirm } from './ConfirmDialog';
import {
  Button,
  IconButton,
  InfoPopover,
  LiveRegion,
  Meter,
  StatusBanner,
  StatusIndicator,
  ToggleGroup,
  useDialogA11y,
  useStickyScrollPadding,
} from './ui';
import { formatConfirmationTimestamp } from '../lib/confirmationTime';
import { getRankVisuals } from '../lib/conferenceEvidence';
import type { AssessmentRank } from '../lib/pupilItems';

interface ConferenceRound {
  id?: string;
  name?: string | null;
  startsOn?: string | null;
  endsOn?: string | null;
  createdAt?: string | null;
}

function formatConferenceRoundLabel(round: ConferenceRound | null): string {
  const trimmedName = round?.name?.trim();
  if (trimmedName) return trimmedName;

  const rawDate = round?.endsOn ?? round?.startsOn ?? round?.createdAt;
  if (rawDate) {
    const parsed = new Date(rawDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toLocaleDateString('de-AT');
    }
  }

  return new Date().toLocaleDateString('de-AT');
}

/** One teacher who proposed a rank other than the one the board decided on. */
export interface DissentingVote {
  teacherShort: string;
  teacherName: string;
  subjectCode: string;
  proposedStatus: string;
  /** Weekly lessons this vote carried, which is the weight behind the dissent. */
  hours: number;
  /** The teacher's own justification, when they wrote one. */
  comment?: string | null;
}

/**
 * The votes that disagree with the rank the conference just decided.
 *
 * A decision is a weighted majority, never unanimity, and the board is entitled
 * to see who disagreed before the stamp goes on: "2 Gegenstimmen (6h Lehrling)"
 * is the sentence that stops a hasty confirmation. Only submitted votes count —
 * a teacher who never cast a ballot is missing, not dissenting.
 */
export function dissentingVotes(
  teacherVotes: ConferenceTeacherVote[],
  decidedRank: string | null | undefined,
): DissentingVote[] {
  if (!decidedRank) return [];
  return teacherVotes
    .filter((tv) => tv.isSubmitted && tv.proposedStatus && tv.proposedStatus !== decidedRank)
    .map((tv) => ({
      teacherShort: tv.teacherShort,
      teacherName: tv.teacherName,
      subjectCode: tv.subjectCode,
      proposedStatus: tv.proposedStatus as string,
      hours: tv.hours ?? 2,
      comment: tv.comment ?? null,
    }));
}

/** The one-line summary of a dissent, or null when the decision was unanimous. */
export function describeDissent(dissenters: DissentingVote[]): string | null {
  if (dissenters.length === 0) return null;
  // Group by the rank they proposed, so "6h Lehrling" reads as one position
  // rather than two unrelated teachers.
  const byRank = new Map<string, number>();
  for (const d of dissenters) {
    byRank.set(d.proposedStatus, (byRank.get(d.proposedStatus) ?? 0) + d.hours);
  }
  const positions = [...byRank.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([rank, hours]) => `${hours}h ${rank}`)
    .join(', ');
  return `${dissenters.length} Gegenstimme${dissenters.length === 1 ? '' : 'n'} (${positions})`;
}

type VoteRank = ConferenceRank | null;

/**
 * Rebuild the vote map from a fresh summary without discarding the chair's work.
 *
 * loadData() runs after every single accept/withdraw, and it used to rebuild
 * pupilVotes from the server response alone. In table mode that silently replaced
 * every rank the chair had changed for other pupils with the server's suggestion,
 * so the subsequent "Klasse bestätigen" submitted ranks nobody had chosen. Keep a
 * local rank when it differs from what the server currently proposes and the pupil
 * is not confirmed yet; everything else follows the server so co-chairs' decisions
 * still appear.
 */
function mergeVotes(
  summary: ConferencePupilSummary[],
  previous: Record<number, { rank: VoteRank }>,
): Record<number, { rank: VoteRank }> {
  const next: Record<number, { rank: VoteRank }> = {};
  for (const pupil of summary) {
    const serverRank = pupil.finalRank ?? pupil.suggestedRank ?? null;
    const localRank = previous[pupil.id]?.rank ?? null;
    const keepLocal = !pupil.isConfirmed && localRank !== null && localRank !== serverRank;
    next[pupil.id] = { rank: keepLocal ? localRank : serverRank };
  }
  return next;
}

interface ConferenceVotingModalProps {
  classes: SchoolClass[];
  initialClassId: number;
  currentUser?: User | null;
  onClose: () => void;
  onOpenAllClassesExport?: () => void;
  onVotesUpdated?: () => void;
  /** Test/embedding seam; production defaults to the editable list. */
  initialViewMode?: 'walkthrough' | 'table';
}

export const ConferenceVotingModal: React.FC<ConferenceVotingModalProps> = ({
  classes,
  initialClassId,
  currentUser,
  onClose,
  onOpenAllClassesExport,
  onVotesUpdated,
  initialViewMode = 'table',
}) => {
  const [selectedClassId, setSelectedClassId] = useState<number>(initialClassId);
  const [loading, setLoading] = useState(true);
  const [round, setRound] = useState<ConferenceRound | null>(null);
  const [totalTeachers, setTotalTeachers] = useState(1);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [pupils, setPupils] = useState<ConferencePupilSummary[]>([]);
  const [currentPupilIndex, setCurrentPupilIndex] = useState<number>(0);
  const [submittingId, setSubmittingId] = useState<number | null>(null);
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const confirm = useConfirm();
  const [error, setError] = useState<string | null>(null);
  // The editable list is the default working surface; the walkthrough remains
  // available for the beamer/presentation.
  const [viewMode, setViewMode] = useState<'walkthrough' | 'table'>(initialViewMode);

  // Local state for vote adjustments per pupil before submitting. `null` is a
  // real state for a pupil the conference has not decided yet; it must not be
  // sent to the server as if it were a rank.
  const [pupilVotes, setPupilVotes] = useState<
    Record<number, { rank: 'Lehrling' | 'Geselle' | 'Meister' | null }>
  >({});
  const loadGenerationRef = useRef(0);
  const currentPupilIdRef = useRef<number | null>(null);
  // The class the modal is showing *now*; a response for any other class is stale.
  const selectedClassIdRef = useRef(selectedClassId);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const tableStickyHeaderRef = useRef<HTMLDivElement>(null);

  useStickyScrollPadding(tableScrollRef, tableStickyHeaderRef, {
    enabled: !loading && pupils.length > 0 && viewMode === 'table',
  });

  const formatTimestamp = formatConfirmationTimestamp;

  const currentClass = classes.find((c) => c.id === selectedClassId) || classes[0];
  const currentClassIndex = classes.findIndex((c) => c.id === selectedClassId);

  // Check if current user is KV for the selected class
  const teacherShort = currentUser?.teacher?.shortName?.toUpperCase();
  const isAdmin = currentUser?.role === 'admin';

  const isClassKv = Boolean(
    currentClass &&
      teacherShort &&
      ((currentClass.headTeacher1 &&
        currentClass.headTeacher1.toUpperCase().includes(teacherShort)) ||
        (currentClass.headTeacher2 &&
          currentClass.headTeacher2.toUpperCase().includes(teacherShort))),
  );

  const headerRoleLabel = isAdmin
    ? 'Schulleitung'
    : isClassKv || currentUser?.role === 'head_teacher'
      ? 'Klassenvorstand'
      : 'Konferenz';
  const headerRoundLabel = formatConferenceRoundLabel(round);

  const loadData = async (cid: number, resetToFirstPupil = false) => {
    // A vote for class 1A can finish after the chair has switched to 2B. Applying
    // it would show 1A's pupils under 2B's header and make the old response the
    // newest generation, discarding the load that actually belongs on screen.
    if (cid !== selectedClassIdRef.current) return;
    const generation = ++loadGenerationRef.current;
    setLoading(true);
    setError(null);
    try {
      const data = await getConferenceSummary(cid);
      if (generation !== loadGenerationRef.current) return;
      if (cid !== selectedClassIdRef.current) return;
      const summary: ConferencePupilSummary[] = data.summary || [];
      setRound(data.round ?? null);
      setTotalTeachers(data.totalClassTeachers || 1);
      setIsAuthorized(data.isAuthorized);
      setPupils(summary);

      // Keep the chair on the same pupil after a vote; only a class change
      // starts the walkthrough from the first pupil.
      const previousPupilId = currentPupilIdRef.current;
      const previousIndex = previousPupilId
        ? summary.findIndex((pupil) => pupil.id === previousPupilId)
        : -1;
      setCurrentPupilIndex(resetToFirstPupil || previousIndex < 0 ? 0 : previousIndex);

      // An undecided pupil starts from the hours-weighted suggestion. Sending
      // null to /vote is rejected by the server and leaves the board stuck.
      setPupilVotes((previous) => mergeVotes(summary, previous));
    } catch (e: any) {
      if (generation !== loadGenerationRef.current) return;
      setError(e.message || 'Fehler beim Laden der Konferenzdaten');
    } finally {
      if (generation === loadGenerationRef.current) setLoading(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: Reload conference data only when selectedClassId changes.
  useEffect(() => {
    if (selectedClassId) {
      selectedClassIdRef.current = selectedClassId;
      currentPupilIdRef.current = null;
      void loadData(selectedClassId, true);
    }
  }, [selectedClassId]);

  // Remember the pupil currently on screen so a post-vote reload can keep it.
  useEffect(() => {
    currentPupilIdRef.current = pupils[currentPupilIndex]?.id ?? null;
  }, [pupils, currentPupilIndex]);

  // Keyboard navigation for pupil walk-through
  // biome-ignore lint/correctness/useExhaustiveDependencies: Arrow navigation helpers close over currentPupilIndex and pupils.length.
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (viewMode !== 'walkthrough') return;
      // Never move the pupil selection while the chair is typing a comment.
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'ArrowLeft') {
        goToPrevPupil();
      } else if (e.key === 'ArrowRight') {
        goToNextPupil();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [currentPupilIndex, pupils.length, viewMode]);

  const handleRankChange = (pupilId: number, rank: 'Lehrling' | 'Geselle' | 'Meister') => {
    setPupilVotes((prev) => ({
      ...prev,
      [pupilId]: {
        ...prev[pupilId],
        rank,
      },
    }));
  };

  // Toggle acceptance (Angenommen / Zurücknehmen)
  const handleToggleVoteSingle = async (p: ConferencePupilSummary) => {
    const cur = pupilVotes[p.id] || { rank: p.finalRank ?? p.suggestedRank ?? null };
    if (!p.isConfirmed && !cur.rank) {
      setError(
        'Für diese Schüler/in liegt noch kein Rangvorschlag vor. Bitte zuerst einen Rang wählen.',
      );
      return;
    }
    setSubmittingId(p.id);
    setError(null);
    try {
      if (p.isConfirmed) {
        // Toggle OFF / Revoke accidental acceptance. The server does not need a
        // rank for an unconfirm, so an absent rank is sent as an omitted field.
        await voteConference(selectedClassId, p.id, cur.rank ?? undefined, undefined, 'unconfirm');
      } else {
        // Confirm with official conference timestamp
        await voteConference(
          selectedClassId,
          p.id,
          cur.rank ?? undefined,
          `Beschluss der Klassenkonferenz vom ${new Date().toLocaleDateString('de-AT')}`,
          'confirm',
        );
      }
      await loadData(selectedClassId);
      if (onVotesUpdated) onVotesUpdated();
    } catch (e: any) {
      setError(e.message || 'Fehler beim Speichern des Konferenzbeschlusses');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleAcceptAllProposals = async () => {
    if (!isAuthorized || loading || batchSubmitting || pupils.length === 0) return;

    const items = pupils.map((p) => {
      const cur = pupilVotes[p.id];
      return {
        pupilId: p.id,
        rank: cur?.rank ?? p.finalRank ?? p.suggestedRank ?? null,
      };
    });
    const undecided = items.filter((item) => !item.rank);
    if (undecided.length > 0) {
      setError(
        `${undecided.length} Schüler/in(nen) haben noch keinen Rangvorschlag. Bitte einzeln entscheiden oder zuerst einen Rang wählen.`,
      );
      return;
    }

    const ok = await confirm({
      title: `Alle ${pupils.length} Einstufungen annehmen?`,
      message: `Alle vorgeschlagenen Einstufungen für Klasse ${currentClass?.name} werden als Beschluss erfasst. Die Beteiligung je Schüler/in bleibt dabei sichtbar. Einzelne Entscheidungen lassen sich danach zurücknehmen.`,
      confirmLabel: 'Alle annehmen',
      tone: 'danger',
    });
    if (!ok) return;
    setBatchSubmitting(true);
    setError(null);
    try {
      await voteAllConference(selectedClassId, items as Array<{ pupilId: number; rank: string }>);
      await loadData(selectedClassId);
      if (onVotesUpdated) onVotesUpdated();
    } catch (e: any) {
      setError(e.message || 'Fehler beim Stapel-Beschluss');
    } finally {
      setBatchSubmitting(false);
    }
  };

  const goToPrevClass = () => {
    if (currentClassIndex > 0) {
      setSelectedClassId(classes[currentClassIndex - 1].id);
    }
  };

  const goToNextClass = () => {
    if (currentClassIndex < classes.length - 1) {
      setSelectedClassId(classes[currentClassIndex + 1].id);
    }
  };

  const goToPrevPupil = () => {
    if (currentPupilIndex > 0) {
      setCurrentPupilIndex((prev) => prev - 1);
    }
  };

  const goToNextPupil = () => {
    if (currentPupilIndex < pupils.length - 1) {
      setCurrentPupilIndex((prev) => prev + 1);
    }
  };

  // Full-screen modal: shared focus trap, initial focus, Escape and focus restore.
  const {
    dialogRef,
    handleKeyDown: handleDialogKeyDown,
    initialFocusRef: closeButtonRef,
  } = useDialogA11y({ onClose, labelledBy: 'conference-mode-title' });

  const confirmedCount = pupils.filter((p) => p.isConfirmed).length;
  const rankForPupil = (p: ConferencePupilSummary) =>
    pupilVotes[p.id]?.rank ?? p.finalRank ?? p.suggestedRank ?? null;
  const missingRankCount = pupils.filter((p) => !rankForPupil(p)).length;
  const canBatchConfirm =
    isAuthorized && !loading && !batchSubmitting && pupils.length > 0 && missingRankCount === 0;
  const batchDisabledReason =
    missingRankCount > 0
      ? `Noch ${missingRankCount} Schüler/in(nen) ohne Rangvorschlag in Klasse ${currentClass?.name}`
      : undefined;
  const currentPupil = pupils[currentPupilIndex];

  const modalContent = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="conference-mode-title"
      tabIndex={-1}
      onKeyDown={handleDialogKeyDown}
      className="fullscreen-modal-shell fixed inset-0 z-50 bg-surface-0 flex flex-col w-screen h-screen overflow-hidden text-on-surface"
    >
      {/* Top Vollbild Header Bar */}
      <div className="p-3.5 px-3 sm:px-6 border-b border-hairline bg-surface-1/90 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-4 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-full bg-amber-400 animate-pulse" />
            <h2
              id="conference-mode-title"
              className="text-xl font-bold text-on-surface tracking-tight flex items-center gap-2"
            >
              <span>Konferenz-Modus</span>
              <span className="text-sm px-2.5 py-0.5 rounded-lg bg-amber-500/20 text-caution border border-amber-500/30 uppercase font-bold tracking-wider">
                {headerRoleLabel}
              </span>
            </h2>
          </div>

          {/* Class Stepper & Pills */}
          <div className="flex items-center gap-1.5 bg-surface-0/80 p-1 rounded-2xl border border-hairline">
            <IconButton
              label="Vorherige Klasse"
              tooltip
              size="sm"
              onClick={goToPrevClass}
              disabled={currentClassIndex <= 0}
              className="rounded-xl hover:bg-surface-2 text-on-surface-muted hover:text-on-surface disabled:opacity-30"
            >
              <ChevronLeft className="w-4 h-4" />
            </IconButton>

            <ToggleGroup<string>
              aria-label="Klassenauswahl"
              value={String(selectedClassId)}
              onChange={(classId) => setSelectedClassId(Number(classId))}
              className="flex items-center gap-1 overflow-x-auto max-w-md px-1"
              itemClassName="px-3 py-1 rounded-xl font-bold text-sm transition flex items-center gap-1"
              activeItemClassName="bg-(--btn-primary-bg) text-(--btn-primary-fg) shadow-sm"
              inactiveItemClassName="text-on-surface-muted hover:text-on-surface hover:bg-surface-2"
              items={classes.map((cls) => {
                const isThisClassKv = Boolean(
                  teacherShort &&
                    ((cls.headTeacher1 && cls.headTeacher1.toUpperCase().includes(teacherShort)) ||
                      (cls.headTeacher2 && cls.headTeacher2.toUpperCase().includes(teacherShort))),
                );

                return {
                  value: String(cls.id),
                  label: cls.name,
                  badge: isThisClassKv ? (
                    <span
                      className="w-1.5 h-1.5 rounded-full bg-sky-400"
                      title="Klassenvorstand"
                      aria-hidden="true"
                    />
                  ) : undefined,
                };
              })}
            />

            <IconButton
              label="Nächste Klasse"
              tooltip
              size="sm"
              onClick={goToNextClass}
              disabled={currentClassIndex >= classes.length - 1}
              className="rounded-xl hover:bg-surface-2 text-on-surface-muted hover:text-on-surface disabled:opacity-30"
            >
              <ChevronRight className="w-4 h-4" />
            </IconButton>
          </div>
        </div>

        {/* Right Action Controls & View Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden lg:flex items-center gap-3 text-sm text-on-surface-muted tabular">
            <span className="flex items-center gap-1.5 text-caution font-bold bg-amber-400/10 px-2.5 py-1 rounded-xl border border-amber-400/20">
              <Calendar className="w-3.5 h-3.5" />
              <span>{headerRoundLabel}</span>
            </span>
            <span className="flex items-center gap-1 text-on-surface-variant font-medium">
              <Users className="w-3.5 h-3.5 text-info" />
              {totalTeachers} Lehrpersonen ({currentClass?.name})
            </span>
            <span className="bg-surface-2 px-3 py-1 rounded-xl text-on-surface-variant font-bold border border-hairline-strong">
              Beschlüsse: <strong className="text-on-surface">{confirmedCount}</strong> /{' '}
              {pupils.length}
            </span>
          </div>

          {/* View Mode Toggle: Walk-Through Presentation vs Overview Table */}
          <ToggleGroup<'walkthrough' | 'table'>
            aria-label="Ansichtsmodus"
            value={viewMode}
            onChange={setViewMode}
            className="flex items-center bg-surface-0 p-0.5 rounded-xl border border-hairline"
            itemClassName="px-2.5 py-1 rounded-lg text-sm font-bold transition flex items-center gap-1"
            activeItemClassName="bg-surface-2 text-on-surface shadow-sm"
            inactiveItemClassName="text-on-surface-muted hover:text-on-surface"
            items={[
              {
                value: 'walkthrough',
                title: 'Präsentationsansicht (Schüler für Schüler)',
                icon: <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />,
                label: <span className="sr-only sm:not-sr-only">Präsentation</span>,
              },
              {
                value: 'table',
                title: 'Liste zum Bearbeiten: Vorschläge vorausgewählt',
                icon: <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />,
                label: <span className="sr-only sm:not-sr-only">Bearbeiten</span>,
              },
            ]}
          />

          {/* All Classes PDF Export */}
          {onOpenAllClassesExport && (
            <button
              type="button"
              onClick={onOpenAllClassesExport}
              className="px-3 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface hover:text-on-surface font-bold text-sm flex items-center gap-1.5 transition border border-hairline-strong shadow-sm"
              title="Gesamtexport aller Klassen (1 Seite pro Klasse) vor und nach der Konferenz als PDF"
            >
              <FileText className="w-3.5 h-3.5 text-positive" />
              <span className="hidden sm:inline">Gesamtexport (PDF)</span>
              <span className="sm:hidden">PDF</span>
            </button>
          )}

          {isAuthorized && pupils.length > 0 && (
            <Button
              variant="success"
              size="sm"
              onClick={() => void handleAcceptAllProposals()}
              disabled={!canBatchConfirm}
              title={batchDisabledReason}
              className="rounded-xl px-3.5 py-1.5 gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{batchSubmitting ? 'Speichere...' : 'Alle annehmen'}</span>
            </Button>
          )}

          <button
            type="button"
            ref={closeButtonRef}
            onClick={onClose}
            className="pressable focus-ring p-2 text-on-surface-muted hover:text-on-surface rounded-xl bg-surface-2 hover:bg-surface-3 transition"
            title="Vollbild schließen"
            aria-label="Konferenz-Modus schließen"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Error notification */}
      {error && (
        <StatusBanner
          tone="error"
          icon={<AlertCircle className="w-4 h-4" />}
          action={
            <button
              type="button"
              onClick={() => void loadData(selectedClassId)}
              disabled={loading}
              className="px-3 py-1 rounded-lg bg-critical/20 hover:bg-critical/30 border border-critical/40 text-critical font-bold text-sm flex items-center gap-1.5 shrink-0 transition disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Erneut laden</span>
            </button>
          }
          className="rounded-none border-x-0 border-t-0 border-b px-6 py-2.5 shrink-0"
        >
          {error}
        </StatusBanner>
      )}

      {/* Persistent walkthrough announcer for keyboard and button pupil navigation */}
      <LiveRegion visuallyHidden>
        {!loading && viewMode === 'walkthrough' && currentPupil
          ? `${currentPupil.fullName}, Schüler*in ${currentPupilIndex + 1} von ${pupils.length}`
          : ''}
      </LiveRegion>

      {/* Main Content Area */}
      <LiveRegion
        className={
          loading || pupils.length === 0
            ? 'flex-1 flex items-center justify-center text-on-surface-muted text-sm'
            : undefined
        }
      >
        {loading
          ? `Lade Konferenzdaten für Klasse ${currentClass?.name}...`
          : pupils.length === 0
            ? `Keine aktiven Schüler in Klasse ${currentClass?.name} gefunden.`
            : null}
      </LiveRegion>
      {!loading &&
        pupils.length > 0 &&
        (viewMode === 'walkthrough' && currentPupil ? (
          /* ========================================================================= */
          /* WALKTHROUGH PRESENTATION MODE (Schüler für Schüler Beamer-Präsentation)   */
          /* ========================================================================= */
          <div
            data-mode="beamer"
            className="fullscreen-modal-pane flex-1 flex flex-col justify-between overflow-y-auto p-4 md:p-6 max-w-6xl w-full mx-auto"
          >
            {(() => {
              const p = currentPupil;
              const cur = pupilVotes[p.id] || {
                rank: p.finalRank ?? p.suggestedRank ?? null,
              };

              // Derived only from submitted evaluations. No roster-derived headcount.
              const participation = describeParticipation(p.participation, p.voteStats);

              // Badge colour for this pupil's decided rank, from the shared
              // helper so the conference view and the assessment grid agree.
              // The evidence bars below carry their own per-subject colour and
              // deliberately do NOT use this pupil-level colour.
              const rankVisuals = getRankVisuals(cur.rank);
              const { badgeBg } = rankVisuals;

              // Who disagreed with the rank on screen, while the board is still
              // looking at the decision card and can still change its mind.
              const dissent = dissentingVotes(p.teacherVotes, cur.rank);
              const dissentSummary = describeDissent(dissent);

              const isSubmitting = submittingId === p.id;
              const greenCards = p.cards?.green || [];
              const yellowCards = p.cards?.yellow || [];
              const redCards = p.cards?.red || [];

              return (
                <div className="space-y-5">
                  {/* 1. Top Pupil Header & Rank Banner */}
                  <div className="bg-surface-1 border border-hairline rounded-3xl p-5 md:p-6 shadow-lg">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 text-sm text-on-surface-muted font-bold mb-1">
                          <span className="px-2 py-0.5 rounded-lg bg-surface-2 text-on-surface-variant">
                            Schüler {currentPupilIndex + 1} von {pupils.length}
                          </span>
                          <span>· Klasse {currentClass?.name}</span>
                          {p.isConfirmed && (
                            <span className="inline-flex items-center gap-1 text-positive font-bold">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Beschluss erfasst</span>
                            </span>
                          )}
                        </div>
                        <h3 className="text-2xl md:text-3xl font-bold text-on-surface tracking-tight">
                          {p.fullName}
                        </h3>
                      </div>

                      {/* Rank Badge & Red Card Demotion Indicator */}
                      <div className="flex items-center gap-3">
                        {p.hasRedCardDemotion && (
                          <div className="px-3 py-1 rounded-xl bg-rose-500/20 border border-rose-500/50 text-critical text-sm font-bold flex items-center gap-1.5 animate-pulse">
                            <ShieldAlert className="w-4 h-4 text-critical" />
                            <span>Degradiert durch Karten</span>
                          </div>
                        )}

                        <div
                          className={`px-4 py-1.5 rounded-2xl text-base font-bold uppercase tracking-wider border shadow-md inline-flex items-center gap-2 ${badgeBg}`}
                        >
                          <span
                            className={`w-2.5 h-2.5 rounded-full ${rankVisuals.barColor}`}
                            aria-hidden="true"
                          />
                          <span>{rankVisuals.label}</span>
                        </div>
                      </div>
                    </div>

                    {/* Hours-Weighted Breakdown */}
                    <div className="mt-4 pt-3 border-t border-hairline/80 space-y-3">
                      {/* Hours-Weighted Breakdown Bar */}
                      {p.voteStats?.totalVotedHours ? (
                        <div className="pt-2.5 border-t border-hairline/60">
                          <div className="flex flex-wrap items-center justify-between text-sm text-on-surface-muted mb-1.5 gap-2">
                            <span className="flex items-center gap-1.5 text-on-surface-variant font-medium">
                              <span>⚖️</span>
                              <span>
                                Gewichtung nach Unterrichtsstunden ({p.voteStats.totalVotedHours}{' '}
                                Wochenstunden):
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5">
                              <span>Vorschlag nach Stunden:</span>
                              <strong className="text-caution font-bold">
                                {p.suggestedRank ?? 'keine Mehrheit'}
                              </strong>
                              {p.hasRedCardDemotion && (
                                <InfoPopover
                                  align="end"
                                  label="Rückstufung – Begründung anzeigen"
                                  triggerClassName="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-500/15 border border-rose-500/40 text-xs text-critical font-semibold hover:bg-rose-500/25"
                                  trigger={
                                    <>
                                      <ShieldAlert
                                        className="w-3.5 h-3.5 shrink-0"
                                        aria-hidden="true"
                                      />
                                      <span>Rückstufung</span>
                                    </>
                                  }
                                >
                                  {`Ohne Karten wäre die Einordnung ${p.suggestedRank ?? 'offen'}`}
                                </InfoPopover>
                              )}
                            </span>
                          </div>
                          {/* Segmented color bar of voted hours */}
                          <div className="w-full h-3.5 bg-surface-0 rounded-full overflow-hidden flex border border-hairline divide-x divide-hairline/60 shadow-inner">
                            {(p.voteStats.pctMeister || 0) > 0 && (
                              <Meter
                                decorative
                                value={p.voteStats.pctMeister || 0}
                                className="h-full bg-amber-400 transition-all duration-300"
                                title={`Meister: ${p.voteStats.hoursMeister}h (${p.voteStats.pctMeister}%)`}
                              />
                            )}
                            {(p.voteStats.pctGeselle || 0) > 0 && (
                              <Meter
                                decorative
                                value={p.voteStats.pctGeselle || 0}
                                className="h-full bg-blue-500 transition-all duration-300"
                                title={`Geselle: ${p.voteStats.hoursGeselle}h (${p.voteStats.pctGeselle}%)`}
                              />
                            )}
                            {(p.voteStats.pctLehrling || 0) > 0 && (
                              <Meter
                                decorative
                                value={p.voteStats.pctLehrling || 0}
                                className="h-full bg-rose-500 transition-all duration-300"
                                title={`Lehrling: ${p.voteStats.hoursLehrling}h (${p.voteStats.pctLehrling}%)`}
                              />
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-on-surface-muted mt-1.5 tabular">
                            <span className="text-caution">
                              👑 Meister: {p.voteStats.hoursMeister || 0}h (
                              {p.voteStats.pctMeister || 0}%)
                            </span>
                            <span className="text-info">
                              🔵 Geselle: {p.voteStats.hoursGeselle || 0}h (
                              {p.voteStats.pctGeselle || 0}%)
                            </span>
                            <span className="text-critical">
                              🔴 Lehrling: {p.voteStats.hoursLehrling || 0}h (
                              {p.voteStats.pctLehrling || 0}%)
                            </span>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* 2. Statistical Breakdown: What each teacher voted */}
                  <div className="bg-surface-1 border border-hairline rounded-3xl p-5 shadow-lg">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3 pb-2 border-b border-hairline">
                      <div className="flex items-center gap-2">
                        <FileText className="w-4 h-4 text-caution" />
                        <h4 className="font-bold text-on-surface text-sm uppercase tracking-wider">
                          Lehrer-Votings &amp; Vorschläge ({p.teacherVotes?.length || 0}{' '}
                          {(p.teacherVotes?.length || 0) === 1 ? 'Rückmeldung' : 'Rückmeldungen'} ·{' '}
                          {p.voteStats?.totalVotedHours || 0}h gewichtet)
                        </h4>
                      </div>

                      {/* Quick proposals summary tally */}
                      <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                        <span
                          className="px-2 py-0.5 rounded-lg bg-amber-400/20 text-caution border border-amber-400/30"
                          title={`${p.voteStats?.hoursMeister || 0} Wochenstunden für Meister`}
                        >
                          {p.voteStats?.hoursMeister !== undefined
                            ? `${p.voteStats.hoursMeister}h`
                            : `${p.voteStats?.Meister || 0}x`}{' '}
                          Meister
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-lg bg-blue-500/20 text-info border border-blue-500/30"
                          title={`${p.voteStats?.hoursGeselle || 0} Wochenstunden für Geselle`}
                        >
                          {p.voteStats?.hoursGeselle !== undefined
                            ? `${p.voteStats.hoursGeselle}h`
                            : `${p.voteStats?.Geselle || 0}x`}{' '}
                          Geselle
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-lg bg-rose-500/20 text-critical border border-rose-500/30"
                          title={`${p.voteStats?.hoursLehrling || 0} Wochenstunden für Lehrling`}
                        >
                          {p.voteStats?.hoursLehrling !== undefined
                            ? `${p.voteStats.hoursLehrling}h`
                            : `${p.voteStats?.Lehrling || 0}x`}{' '}
                          Lehrling
                        </span>
                      </div>
                    </div>

                    {p.teacherVotes && p.teacherVotes.length > 0 ? (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                        {p.teacherVotes.map((tv, i) => {
                          const proposedRank = tv.isSubmitted
                            ? (tv.proposedStatus as AssessmentRank | null | undefined)
                            : null;
                          const proposalVisuals = getRankVisuals(proposedRank);
                          const proposalLabel =
                            tv.isSubmitted && tv.proposedStatus ? tv.proposedStatus : 'Ausstehend';

                          return (
                            <article
                              // biome-ignore lint/suspicious/noArrayIndexKey: Index disambiguates duplicate teacher+subject entries in the rendered vote list.
                              key={`${tv.teacherId}-${tv.subjectCode}-${i}`}
                              aria-label={`${tv.subjectCode} · ${tv.teacherShort}`}
                              className="bg-surface-0/70 border border-hairline/80 rounded-2xl p-4 flex flex-col justify-between"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2 mb-2">
                                  <span className="font-bold text-on-surface text-sm">
                                    {tv.subjectCode} · {tv.teacherShort}
                                  </span>
                                  <span
                                    className={`px-2.5 py-0.5 rounded-lg text-sm font-bold uppercase border ${proposalVisuals.badgeBg}`}
                                  >
                                    {proposalLabel}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5 text-sm text-on-surface-muted mb-2 tabular">
                                  <span className="px-1.5 py-0.5 rounded bg-surface-1 border border-hairline font-bold text-caution">
                                    ⏱️ {tv.hours ?? 2}h / Woche
                                  </span>
                                  {tv.isTeamTeaching && (
                                    <span
                                      className="px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-caution font-semibold"
                                      title="Hauptfach Team-Teaching (D, M, E)"
                                    >
                                      Team-Teaching
                                    </span>
                                  )}
                                  {tv.isSubmitted && (
                                    <span className="text-on-surface-muted">
                                      (Gewicht: {tv.weight ?? tv.hours ?? 2})
                                    </span>
                                  )}
                                </div>

                                {tv.isSubmitted && (
                                  <div className="text-sm text-on-surface-muted mb-1.5 tabular">
                                    Kriterien:{' '}
                                    <strong className="text-on-surface">{tv.positiveCount}</strong>{' '}
                                    positiv
                                  </div>
                                )}

                                {tv.isSubmitted && tv.comment && (
                                  <p className="text-sm text-on-surface-variant italic bg-surface-1/60 p-2.5 rounded-xl border border-hairline break-words">
                                    &bdquo;{tv.comment}&ldquo;
                                  </p>
                                )}
                              </div>

                              {tv.isSubmitted && tv.nextStep && (
                                <div className="text-sm text-on-surface-muted mt-2.5 pt-2 border-t border-hairline/60 break-words">
                                  Nächster Schritt:{' '}
                                  <span className="text-on-surface">{tv.nextStep}</span>
                                </div>
                              )}
                            </article>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="text-sm text-on-surface-muted py-3 italic text-center">
                        Noch keine detaillierten Beobachtungsbögen der Fachlehrer für diesen Schüler
                        abgegeben.
                      </p>
                    )}
                  </div>

                  {/* 3. Verhaltenskarten mit Infotext (Grün, Gelb, Rot) */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {/* Grüne Karten */}
                    <div className="bg-surface-1 border border-hairline rounded-3xl p-4 shadow-lg flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-hairline">
                          <span className="font-bold text-sm text-positive flex items-center gap-1.5">
                            <span>★</span>
                            <span>Grüne Karten</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-lg bg-emerald-500/20 text-positive text-sm font-bold border border-emerald-500/30">
                            {greenCards.length}
                          </span>
                        </div>

                        {greenCards.length > 0 ? (
                          <div className="space-y-2">
                            {greenCards.map((c) => (
                              <div
                                key={c.id}
                                className="p-2.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-sm"
                              >
                                <div className="text-sm text-on-surface-muted font-bold mb-0.5 tabular">
                                  von {c.teacherShort} ·{' '}
                                  {new Date(c.createdAt).toLocaleDateString('de-AT')}
                                </div>
                                <div className="text-on-surface break-words">
                                  {c.note || 'Kein Text hinterlegt'}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-on-surface-muted py-4 text-center italic">
                            Keine grünen Karten vorhanden.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Gelbe Karten */}
                    <div className="bg-surface-1 border border-hairline rounded-3xl p-4 shadow-lg flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-hairline">
                          <span className="font-bold text-sm text-caution flex items-center gap-1.5">
                            <span>▲</span>
                            <span>Gelbe Karten</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-sm font-bold border ${
                              yellowCards.length >= 2
                                ? 'bg-rose-500/20 text-critical border-rose-500/40 animate-pulse'
                                : 'bg-amber-500/20 text-caution border-amber-500/30'
                            }`}
                          >
                            {yellowCards.length} {yellowCards.length >= 2 ? '(Mahnstufe)' : ''}
                          </span>
                        </div>

                        {yellowCards.length > 0 ? (
                          <div className="space-y-2">
                            {yellowCards.map((c) => (
                              <div
                                key={c.id}
                                className="p-2.5 rounded-xl bg-amber-500/5 border border-amber-500/20 text-sm"
                              >
                                <div className="text-sm text-on-surface-muted font-bold mb-0.5 tabular">
                                  von {c.teacherShort} ·{' '}
                                  {new Date(c.createdAt).toLocaleDateString('de-AT')}
                                </div>
                                <div className="text-on-surface break-words">
                                  {c.note || 'Kein Text hinterlegt'}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-on-surface-muted py-4 text-center italic">
                            Keine gelben Karten vorhanden.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Rote Karten */}
                    <div
                      className={`bg-surface-1 border rounded-3xl p-4 shadow-lg flex flex-col justify-between ${
                        redCards.length > 0 ? 'border-rose-500/60 shadow-sm' : 'border-hairline'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between pb-2 mb-2 border-b border-hairline">
                          <span className="font-bold text-sm text-critical flex items-center gap-1.5">
                            <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Rote Karten (Rangverlust)</span>
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-lg text-sm font-bold border ${
                              redCards.length > 0
                                ? 'bg-rose-500/30 text-critical border-rose-500/60 shadow-md shadow-sm'
                                : 'bg-surface-2 text-on-surface-muted border-hairline-strong'
                            }`}
                          >
                            {redCards.length} {redCards.length > 0 ? '(Rangverlust)' : ''}
                          </span>
                        </div>

                        {redCards.length > 0 ? (
                          <div className="space-y-2">
                            {redCards.map((c) => (
                              <div
                                key={c.id}
                                className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-sm"
                              >
                                <div className="text-sm text-critical font-bold mb-0.5 flex items-center gap-1 tabular">
                                  <ShieldAlert className="w-3.5 h-3.5 text-critical shrink-0" />
                                  <span>
                                    von {c.teacherShort} ·{' '}
                                    {new Date(c.createdAt).toLocaleDateString('de-AT')}
                                  </span>
                                </div>
                                <div className="text-on-surface font-medium break-words">
                                  {c.note || 'Keine Beschreibung angegeben'}
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-sm text-on-surface-muted py-4 text-center italic">
                            Keine roten Karten erfasst.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 4. Konferenz-Beschluss & Abstimmung Card */}
                  <div className="bg-surface-1/90 border-2 border-amber-500/40 rounded-3xl p-5 md:p-6 shadow-lg flex flex-col md:flex-row md:items-center justify-between gap-5">
                    <div className="flex flex-wrap items-center gap-6">
                      {/* Rank Selection */}
                      <div>
                        <div className="text-sm font-bold uppercase tracking-wider text-caution mb-1.5 flex flex-wrap items-center gap-2">
                          <span>Festgelegter Rang</span>
                          {p.suggestedRank && p.suggestedRank !== cur.rank && isAuthorized && (
                            <button
                              type="button"
                              onClick={() => handleRankChange(p.id, p.suggestedRank!)}
                              className="text-sm px-2.5 py-0.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-caution border border-amber-500/30 font-bold transition flex items-center gap-1 active:scale-95 cursor-pointer"
                              title="Vorschlag nach Unterrichtsstunden übernehmen"
                            >
                              <span>⚖️ Stunden-Vorschlag ({p.suggestedRank}) übernehmen</span>
                            </button>
                          )}
                        </div>
                        {isAuthorized ? (
                          <ToggleGroup<'Meister' | 'Geselle' | 'Lehrling'>
                            aria-label={`Rang für ${p.fullName}`}
                            value={(cur.rank as 'Meister' | 'Geselle' | 'Lehrling' | null) ?? null}
                            onChange={(rank) => handleRankChange(p.id, rank)}
                            className="inline-flex items-center p-1 bg-surface-0 border border-hairline rounded-2xl gap-1 shadow-sm"
                            itemClassName="px-3 py-1.5 rounded-xl text-sm font-bold transition flex items-center gap-1.5 active:scale-95"
                            inactiveItemClassName="text-on-surface-muted hover:text-on-surface hover:bg-surface-1"
                            items={[
                              {
                                value: 'Meister',
                                label: 'Meister',
                                icon: <span aria-hidden="true">👑</span>,
                                activeClassName:
                                  'bg-amber-400 text-on-accent shadow-md ring-1 ring-amber-300',
                              },
                              {
                                value: 'Geselle',
                                label: 'Geselle',
                                icon: <span aria-hidden="true">🔵</span>,
                                activeClassName:
                                  'bg-blue-500 text-on-surface shadow-md ring-1 ring-blue-400',
                              },
                              {
                                value: 'Lehrling',
                                label: 'Lehrling',
                                icon: <span aria-hidden="true">🔴</span>,
                                activeClassName:
                                  'bg-rose-500 text-on-surface shadow-md ring-1 ring-rose-400',
                              },
                            ]}
                          />
                        ) : (
                          <span
                            className={`px-3 py-1.5 rounded-xl text-sm font-bold border inline-flex items-center gap-1.5 ${badgeBg}`}
                          >
                            <span
                              className={`w-2 h-2 rounded-full ${rankVisuals.barColor}`}
                              aria-hidden="true"
                            />
                            <span>{rankVisuals.label}</span>
                          </span>
                        )}
                      </div>

                      {/* Participation and hours-weighted split */}
                      <div>
                        <div className="text-sm font-bold uppercase tracking-wider text-on-surface-muted mb-1.5">
                          Beteiligung
                        </div>
                        <div className="text-sm font-bold text-on-surface tabular">
                          <span
                            className={participation.missing ? 'text-caution' : 'text-positive'}
                          >
                            {participation.headline}
                          </span>
                          {participation.missing && (
                            <span className="text-on-surface-muted block text-sm font-normal">
                              {participation.missing}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Who disagreed with the decision on screen (Decision 0.3). */}
                      {dissentSummary && (
                        <div>
                          <div className="text-sm font-bold uppercase tracking-wider text-on-surface-muted mb-1.5">
                            Gegenstimmen
                          </div>
                          <div className="text-sm font-bold text-caution flex items-center gap-1.5 tabular">
                            <span>⚠️</span>
                            <span>{dissentSummary}</span>
                          </div>
                          <div className="mt-1 space-y-1">
                            {dissent.map((d) => (
                              <div
                                key={`${d.teacherShort}-${d.subjectCode}`}
                                className="text-sm text-on-surface-muted font-normal flex flex-wrap items-baseline gap-1.5"
                                title={`${d.teacherName} (${d.teacherShort}) schlug ${d.proposedStatus} in ${d.subjectCode} vor`}
                              >
                                <span className="font-bold text-on-surface-variant">
                                  {d.teacherShort}
                                </span>
                                <span>{d.subjectCode}</span>
                                <span className="text-on-surface-muted">→ {d.proposedStatus}</span>
                                <span className="text-on-surface-muted tabular">({d.hours}h)</span>
                                {d.comment && (
                                  <span className="text-on-surface-muted italic break-words">
                                    „{d.comment}“
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Hours-weighted split, never a roster-derived headcount. */}
                      <div>
                        <div className="text-sm font-bold uppercase tracking-wider text-on-surface-muted mb-1.5">
                          Verteilung nach Unterrichtsstunden
                        </div>
                        {participation.hasNoVotes ? (
                          <div className="text-sm font-bold text-on-surface-muted">
                            Keine abgegebenen Bewertungen
                          </div>
                        ) : (
                          <div className="text-sm font-bold text-on-surface tabular">
                            <span className="text-critical">
                              Lehrling {participation.share.Lehrling}%
                            </span>
                            <span className="text-on-surface-muted">{' · '}</span>
                            <span className="text-info">
                              Geselle {participation.share.Geselle}%
                            </span>
                            <span className="text-on-surface-muted">{' · '}</span>
                            <span className="text-caution">
                              Meister {participation.share.Meister}%
                            </span>
                            <span className="text-on-surface-muted block text-sm font-normal">
                              {participation.totalVotedHours} gewichtete Stunden
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: Angenommen Button & Timestamp & Un-accept toggle */}
                    <div className="flex flex-col sm:flex-row items-end sm:items-center gap-3">
                      {p.isConfirmed ? (
                        <div className="text-right sm:mr-2">
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-positive font-bold text-sm">
                            <Check className="w-3.5 h-3.5" />
                            <span>Angenommen</span>
                          </span>
                          <span
                            className="block text-sm text-caution font-mono mt-0.5 tabular"
                            title="Offizieller Konferenzstempel"
                          >
                            {formatTimestamp(p.confirmedAt)}
                          </span>
                        </div>
                      ) : null}

                      {isAuthorized && (
                        <div className="flex items-center gap-2">
                          {p.isConfirmed ? (
                            <button
                              type="button"
                              onClick={() => handleToggleVoteSingle(p)}
                              disabled={isSubmitting}
                              className="px-4 py-2.5 rounded-xl font-bold text-sm flex items-center gap-1.5 bg-surface-2 hover:bg-rose-500/20 hover:text-critical text-on-surface-variant border border-hairline-strong hover:border-rose-500/40 transition active:scale-95"
                              title="Aus Versehen angenommen? Hier klicken, um den Beschluss zurückzusetzen."
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-critical" />
                              <span>{isSubmitting ? 'Widerrufe...' : 'Annahme zurücknehmen'}</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleToggleVoteSingle(p)}
                              disabled={isSubmitting}
                              className="px-6 py-2.5 rounded-xl font-bold text-sm flex items-center gap-2 bg-linear-to-r from-emerald-500 to-emerald-600 hover:from-emerald-400 hover:to-emerald-500 text-on-accent shadow-lg transition active:scale-95"
                            >
                              <Check className="w-4 h-4" />
                              <span>
                                {isSubmitting ? 'Speichere...' : 'Als Beschluss annehmen'}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={goToNextPupil}
                            disabled={currentPupilIndex >= pupils.length - 1}
                            className="px-4 py-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface font-bold text-sm flex items-center gap-1 transition disabled:opacity-30"
                            title="Zum nächsten Schüler"
                          >
                            <span>Nächster</span>
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
          /* ========================================================================= */
          /* TABLE OVERVIEW MODE                                                       */
          /* ========================================================================= */
          <div
            ref={tableScrollRef}
            className="fullscreen-modal-pane flex-1 overflow-y-auto p-6 max-w-7xl w-full mx-auto divide-y divide-hairline/80"
          >
            <div
              ref={tableStickyHeaderRef}
              className="fullscreen-modal-sticky sticky top-0 z-10 -mx-6 -mt-6 mb-4 border-b border-hairline bg-surface-0/95 px-6 py-4 backdrop-blur"
            >
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <h4 className="text-sm font-extrabold text-on-surface">
                    Klasse {currentClass?.name}: Beschlüsse bearbeiten
                  </h4>
                  <p className="mt-0.5 text-2xs text-on-surface-muted">
                    Die vorgeschlagenen Ränge sind vorausgewählt. Ändern Sie nur Abweichungen;
                    danach die ganze Klasse bestätigen.
                  </p>
                  {missingRankCount > 0 && (
                    <p className="mt-1 text-2xs font-bold text-caution" role="status">
                      Noch {missingRankCount} Schüler/in(nen) ohne Rangvorschlag — bitte im Dropdown
                      auswählen.
                    </p>
                  )}
                </div>
                {isAuthorized && (
                  <Button
                    variant="success"
                    onClick={() => void handleAcceptAllProposals()}
                    disabled={!canBatchConfirm}
                    title={batchDisabledReason}
                    className="shrink-0 px-4 py-2 font-extrabold"
                  >
                    {batchSubmitting
                      ? 'Speichere...'
                      : `Klasse bestätigen (${confirmedCount}/${pupils.length})`}
                  </Button>
                )}
              </div>
            </div>
            {pupils.map((pupil, idx) => {
              const cur = pupilVotes[pupil.id] || {
                rank: pupil.finalRank ?? pupil.suggestedRank ?? null,
              };

              // Derived only from submitted evaluations. No roster-derived headcount.
              const participation = describeParticipation(pupil.participation, pupil.voteStats);

              const rankVisuals = getRankVisuals(cur.rank);
              const { badgeBg } = rankVisuals;

              return (
                <div
                  key={pupil.id}
                  className={`py-4 px-5 rounded-2xl transition flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                    pupil.isConfirmed
                      ? 'bg-surface-1/60 border border-hairline/60'
                      : 'hover:bg-surface-1/40'
                  }`}
                >
                  <div className="w-full md:w-80">
                    <div className="flex items-center gap-2">
                      <span className="text-on-surface-muted font-mono text-sm w-6">
                        {idx + 1}.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCurrentPupilIndex(idx);
                          setViewMode('walkthrough');
                        }}
                        className="font-bold text-on-surface text-base leading-tight truncate hover:text-caution text-left"
                      >
                        {pupil.fullName}
                      </button>
                      {pupil.isConfirmed && (
                        <StatusIndicator
                          tone="success"
                          icon={<CheckCircle2 className="w-4 h-4" />}
                          label="Beschluss gefasst"
                          labelVisibility="sr-only"
                          title="Beschluss gefasst"
                        />
                      )}
                      {pupil.hasRedCardDemotion && (
                        <StatusIndicator
                          tone="error"
                          icon={<ShieldAlert className="w-4 h-4" />}
                          label="Degradiert durch Karten"
                          labelVisibility="sr-only"
                          title="Degradiert durch Karten"
                        />
                      )}
                    </div>

                    <div className="mt-2 pl-8 space-y-1.5">
                      {pupil.voteStats?.totalVotedHours ? (
                        <div className="pt-1">
                          <div className="flex items-center justify-between text-2xs text-on-surface-muted mb-0.5">
                            <span>⚖️ Stunden ({pupil.voteStats.totalVotedHours}h):</span>
                            <span className="font-semibold text-caution">
                              {pupil.suggestedRank ?? 'keine Mehrheit'}
                            </span>
                          </div>
                          <div
                            role="img"
                            aria-label={`Stimmenverteilung: Meister ${pupil.voteStats.pctMeister || 0} %, Geselle ${pupil.voteStats.pctGeselle || 0} %, Lehrling ${pupil.voteStats.pctLehrling || 0} %`}
                            className="w-full h-1.5 bg-surface-0 rounded-full overflow-hidden flex border border-hairline"
                          >
                            <Meter
                              decorative
                              value={pupil.voteStats.pctMeister || 0}
                              className="h-full bg-amber-400"
                            />
                            <Meter
                              decorative
                              value={pupil.voteStats.pctGeselle || 0}
                              className="h-full bg-blue-500"
                            />
                            <Meter
                              decorative
                              value={pupil.voteStats.pctLehrling || 0}
                              className="h-full bg-rose-500"
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Middle: Rank, participation & weighted split */}
                  <div className="flex flex-wrap items-center gap-5">
                    <div>
                      <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1">
                        Vorschlag
                      </div>
                      <span
                        className={`inline-flex min-w-[110px] items-center rounded-xl border px-2.5 py-1.5 text-2xs font-bold ${
                          pupil.suggestedRank
                            ? 'border-amber-500/30 bg-amber-500/10 text-caution'
                            : 'border-hairline-strong bg-surface-1 text-on-surface-muted'
                        }`}
                      >
                        {pupil.suggestedRank ?? 'keine Mehrheit'}
                      </span>
                    </div>
                    <div>
                      <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1">
                        Rang
                      </div>
                      {isAuthorized ? (
                        <select
                          value={cur.rank ?? ''}
                          onChange={(event) => {
                            const value = event.target.value;
                            if (
                              value === 'Lehrling' ||
                              value === 'Geselle' ||
                              value === 'Meister'
                            ) {
                              handleRankChange(pupil.id, value);
                            }
                          }}
                          aria-label={`Rang für ${pupil.fullName}`}
                          className={`field min-w-[140px] rounded-xl px-3 py-2 text-sm font-bold focus-ring ${
                            cur.rank
                              ? 'bg-surface-0 text-on-surface'
                              : 'border-accent bg-amber-500/10 text-caution'
                          }`}
                        >
                          <option value="" disabled>
                            Bitte wählen…
                          </option>
                          <option value="Lehrling">Lehrling</option>
                          <option value="Geselle">Geselle</option>
                          <option value="Meister">Meister</option>
                        </select>
                      ) : (
                        <span
                          className={`px-2.5 py-1 rounded-xl text-sm font-bold border ${badgeBg}`}
                        >
                          {rankVisuals.label}
                        </span>
                      )}
                    </div>
                    <div>
                      <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1">
                        Beteiligung
                      </div>
                      <div className="text-sm font-bold text-on-surface">
                        <span className={participation.missing ? 'text-caution' : 'text-positive'}>
                          {participation.headline}
                        </span>
                        {participation.missing && (
                          <span className="text-on-surface-muted block text-2xs font-normal">
                            {participation.missing}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="min-w-[150px]">
                      <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted mb-1">
                        Verteilung (nach Stunden)
                      </div>
                      {participation.hasNoVotes ? (
                        <div className="text-sm font-bold text-on-surface-muted">
                          Keine Bewertungen
                        </div>
                      ) : (
                        <div className="text-sm font-bold text-on-surface">
                          <span className="text-critical">L {participation.share.Lehrling}%</span>
                          <span className="text-on-surface-muted">{' · '}</span>
                          <span className="text-info">G {participation.share.Geselle}%</span>
                          <span className="text-on-surface-muted">{' · '}</span>
                          <span className="text-caution">M {participation.share.Meister}%</span>
                          <span className="text-on-surface-muted block text-2xs font-normal">
                            {participation.totalVotedHours} gewichtete Stunden
                          </span>
                        </div>
                      )}
                    </div>{' '}
                  </div>

                  {/* Right: Angenommen Button & Un-accept toggle */}
                  <div className="flex items-center gap-3">
                    <div className="text-right">
                      {pupil.isConfirmed ? (
                        <>
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-positive font-bold text-sm">
                            <Check className="w-3.5 h-3.5" />
                            <span>Beschluss erfasst</span>
                          </span>
                          <span className="block text-2xs text-on-surface-muted font-mono mt-0.5">
                            {formatTimestamp(pupil.confirmedAt)}
                          </span>
                          {cur.rank && cur.rank !== pupil.finalRank && (
                            <span className="mt-1 block text-2xs font-bold text-caution">
                              geändert — noch nicht gespeichert
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-surface-2 border border-hairline-strong text-on-surface-variant font-bold text-sm">
                          <Clock className="w-3.5 h-3.5 text-caution" />
                          <span>Offen</span>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {/* Bottom Bar: Pupil Carousel & Navigation */}
      <div className="p-3 px-6 border-t border-hairline bg-surface-1/90 flex flex-col md:flex-row md:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={goToPrevPupil}
            disabled={currentPupilIndex <= 0}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface font-bold text-sm flex items-center gap-1 transition disabled:opacity-30"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Vorheriger</span>
          </button>

          {/* Quick Pupil Thumbnails Carousel */}
          <div className="flex items-center gap-1.5 overflow-x-auto max-w-xl py-1">
            {pupils.map((p, idx) => {
              const cur = pupilVotes[p.id] || { rank: p.finalRank ?? p.suggestedRank ?? null };
              const { badgeBg, label: rankLabel, shortLabel } = getRankVisuals(cur.rank);

              return (
                <button
                  type="button"
                  key={p.id}
                  onClick={() => {
                    setCurrentPupilIndex(idx);
                    setViewMode('walkthrough');
                  }}
                  className={`px-2.5 py-1 rounded-xl text-sm font-bold transition flex items-center gap-1.5 shrink-0 border ${
                    currentPupilIndex === idx && viewMode === 'walkthrough'
                      ? 'bg-surface-3 text-on-surface border-amber-400 shadow-sm'
                      : 'bg-surface-0/80 text-on-surface-muted border-hairline hover:text-on-surface'
                  }`}
                  title={`${idx + 1}. ${p.fullName} (${rankLabel})`}
                >
                  <StatusIndicator
                    symbol={shortLabel}
                    label={rankLabel}
                    labelVisibility="sr-only"
                    className={`w-5 h-5 justify-center rounded-full border text-2xs font-extrabold ${badgeBg}`}
                  />
                  <span className="truncate max-w-[80px]">{p.fullName.split(' ')[0]}</span>
                  {p.isConfirmed && (
                    <StatusIndicator
                      tone="success"
                      icon={<Check className="w-3 h-3" />}
                      label="Beschluss gefasst"
                      labelVisibility="sr-only"
                    />
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={goToNextPupil}
            disabled={currentPupilIndex >= pupils.length - 1}
            className="min-h-[44px] px-3 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface font-bold text-sm flex items-center gap-1 transition disabled:opacity-30"
          >
            <span>Nächster</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-on-surface-muted text-sm">
            Schüler <strong className="text-on-surface">{currentPupilIndex + 1}</strong> von{' '}
            {pupils.length}
          </span>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface font-bold text-sm transition"
          >
            Schließen
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
