import React, { useEffect, useRef, useState } from 'react';
import { Award, AlertTriangle, RotateCcw, X } from 'lucide-react';
import { issueCard, revokeCard } from '../services/api';
import {
  isBrowserOffline,
  isOfflineOrNetworkError,
  isRecoverableMutationError,
} from '../services/networkErrors';
import { offlineOutbox } from '../services/offlineOutbox';
import { Button, Dialog, FormField, IconButton, StatusBanner } from './ui';
import { useToast } from './Toast';
import { BehaviorTagPicker } from './BehaviorTagPicker';
import { useBehaviorTags } from '../hooks/useBehaviorTags';
import { LessonSlotFields } from './schulalltag/LessonSlotFields';
import { lessonStatusAt, localDateKey } from './schulalltag/dateHelpers';

interface CardDrawerProps {
  pupilId: number;
  classId: number;
  pupilName: string;
  canManageTags?: boolean;
  onManageTags?: () => void;
  onCardUpdated: () => void;
  onClose: () => void;
}

export const CardDrawer: React.FC<CardDrawerProps> = ({
  pupilId,
  classId,
  pupilName,
  canManageTags = false,
  onManageTags,
  onCardUpdated,
  onClose,
}) => {
  const [note, setNote] = useState('');
  const [tagTab, setTagTab] = useState<'green' | 'yellow'>('green');
  const [selectedTagId, setSelectedTagId] = useState<string | null>(null);
  const { tags: behaviorTags } = useBehaviorTags();
  const [undoCardId, setUndoCardId] = useState<string | null>(null);
  const [undoCountdown, setUndoCountdown] = useState<number | null>(null);
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const undoTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const initialLessonStatus = lessonStatusAt();
  const [outsideLesson] = useState(!initialLessonStatus.inActiveLesson);
  const [retroactive, setRetroactive] = useState(!initialLessonStatus.inActiveLesson);
  const [retroDate, setRetroDate] = useState(() => initialLessonStatus.suggestedDate || localDateKey());
  const [retroPeriod, setRetroPeriod] = useState(initialLessonStatus.suggestedPeriod);

  useEffect(() => () => {
    if (undoTimerRef.current) clearInterval(undoTimerRef.current);
  }, []);

  const submitCard = async (
    type: 'green' | 'yellow',
    noteSnapshot: string,
    tagIdSnapshot?: string | null,
  ) => {
    const cleanNote = noteSnapshot.trim();
    const effectiveTagId =
      tagIdSnapshot !== undefined
        ? tagIdSnapshot
        : (behaviorTags.find((t) => t.id === selectedTagId && t.targetType === type)?.id ?? null);
    if (!cleanNote && !effectiveTagId) {
      toast.error('Bitte wählen Sie ein Verhaltens-Tag oder geben Sie eine kurze Notiz ein.');
      return;
    }
    const colour = type === 'green' ? 'Grüne' : 'Gelbe';
    const retroactiveSlot =
      retroactive && retroDate && retroPeriod ? { date: retroDate, period: retroPeriod } : undefined;
    const matchedTag = effectiveTagId
      ? behaviorTags.find((t) => t.id === effectiveTagId)
      : undefined;
    const enqueueCard = () => {
      offlineOutbox.enqueue({
        kind: 'card',
        label: `${colour} Karte für ${pupilName}`,
        pupilName,
        detail: cleanNote || matchedTag?.label || undefined,
        classId,
        path: '/cards',
        payload: {
          pupilId,
          classId,
          cardType: type,
          note: cleanNote,
          ...(effectiveTagId ? { tagId: effectiveTagId } : {}),
          ...(retroactiveSlot
            ? {
                retroactive: true,
                retroactiveDate: retroactiveSlot.date,
                retroactivePeriod: retroactiveSlot.period,
              }
            : {}),
        },
      });
      setNote('');
      setSelectedTagId(null);
      toast.info(`${colour} Karte für ${pupilName} lokal in Warteschlange gespeichert.`);
    };

    if (isBrowserOffline()) {
      enqueueCard();
      return;
    }

    setLoading(true);
    try {
      const res = retroactiveSlot
        ? await issueCard(
            pupilId,
            classId,
            type,
            cleanNote,
            effectiveTagId ?? null,
            retroactiveSlot,
          )
        : effectiveTagId
          ? await issueCard(pupilId, classId, type, cleanNote, effectiveTagId)
          : await issueCard(pupilId, classId, type, cleanNote);
      onCardUpdated();
      setNote('');
      setSelectedTagId(null);

      // Set 5-second undo buffer
      setUndoCardId(res.card.id);
      setUndoCountdown(5);

      // Only one undo window may be active. Replacing the reference without
      // clearing the old timer let the first card clear the second card's window.
      if (undoTimerRef.current) clearInterval(undoTimerRef.current);
      const interval = setInterval(() => {
        setUndoCountdown((prev) => {
          if (prev === null || prev <= 1) {
            clearInterval(interval);
            if (undoTimerRef.current === interval) undoTimerRef.current = null;
            setUndoCardId(null);
            return null;
          }
          return prev - 1;
        });
      }, 1000);
      undoTimerRef.current = interval;
    } catch (e: any) {
      if (isOfflineOrNetworkError(e)) {
        enqueueCard();
        return;
      }
      const msg = e?.message || 'Karte konnte nicht vergeben werden';
      if (isRecoverableMutationError(e)) {
        toast.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => submitCard(type, noteSnapshot, effectiveTagId),
          },
        });
      } else {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleIssue = async (type: 'green' | 'yellow') => {
    await submitCard(type, note);
  };

  const handleUndo = async () => {
    if (!undoCardId) return;
    try {
      await revokeCard(undoCardId);
      if (undoTimerRef.current) {
        clearInterval(undoTimerRef.current);
        undoTimerRef.current = null;
      }
      setUndoCardId(null);
      setUndoCountdown(null);
      onCardUpdated();
      toast.success('Karte zurückgezogen.');
    } catch (e: any) {
      toast.error(e.message || 'Rückgängig machen fehlgeschlagen');
    }
  };

  return (
    <Dialog
      onClose={onClose}
      align="sheet"
      labelledBy="card-drawer-title"
      panelClassName="w-full max-w-md bg-surface-1 border border-hairline rounded-3xl p-6 shadow-lg relative animate-modal-in"
    >
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 id="card-drawer-title" className="text-lg font-bold text-on-surface">Karte vergeben</h2>
            <p className="text-sm text-caution font-medium">{pupilName}</p>
          </div>
          <IconButton
            label="Schließen"
            onClick={onClose}
            className="text-on-surface-muted hover:text-on-surface hover:bg-surface-2"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>

        {/* Undo Toast */}
        {undoCardId && undoCountdown !== null && (
          <div className="mb-4 p-3.5 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-caution flex items-center justify-between gap-3 animate-pulse">
            <div className="flex items-center gap-1.5 text-sm font-semibold">
              <StatusBanner
                density="inline"
                tone="warning"
                liveMode="polite"
                className="text-sm font-semibold text-caution"
              >
                Karte gespeichert
              </StatusBanner>
              <span aria-live="off" className="tabular-nums">
                ({undoCountdown}s)
              </span>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={handleUndo}
              className="px-3 py-1.5 rounded-xl gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Rückgängig</span>
            </Button>
          </div>
        )}

        {/* Preset behavior tags (Green / Yellow) for two-tap card issuance */}
        <div className="mb-4 space-y-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setTagTab('green');
                setSelectedTagId(null);
              }}
              aria-pressed={tagTab === 'green'}
              className={`focus-ring rounded-lg px-2.5 py-1 text-2xs font-bold transition ${
                tagTab === 'green'
                  ? 'bg-emerald-500/20 text-positive border border-emerald-500/40'
                  : 'bg-surface-2/70 text-on-surface-muted border border-hairline-strong/60 hover:text-on-surface'
              }`}
            >
              Grüne Tags
            </button>
            <button
              type="button"
              onClick={() => {
                setTagTab('yellow');
                setSelectedTagId(null);
              }}
              aria-pressed={tagTab === 'yellow'}
              className={`focus-ring rounded-lg px-2.5 py-1 text-2xs font-bold transition ${
                tagTab === 'yellow'
                  ? 'bg-amber-500/20 text-caution border border-amber-500/40'
                  : 'bg-surface-2/70 text-on-surface-muted border border-hairline-strong/60 hover:text-on-surface'
              }`}
            >
              Gelbe Tags
            </button>
          </div>
          <BehaviorTagPicker
            targetType={tagTab}
            tags={behaviorTags}
            selectedTagId={selectedTagId}
            disabled={loading}
            instantSubmit={!note.trim()}
            onSelectTag={(nextTagId) => {
              if (loading) return;
              if (nextTagId && !note.trim()) {
                setSelectedTagId(nextTagId);
                void submitCard(tagTab, '', nextTagId);
                return;
              }
              setSelectedTagId(nextTagId);
            }}
            canManage={canManageTags}
            onManageTags={onManageTags}
          />
        </div>

        <FormField
          label={
            selectedTagId
              ? 'Begründung / Notiz (optional mit Tag)'
              : 'Begründung / Notiz (optional bei Tag)'
          }
          labelClassName="block text-sm font-semibold text-on-surface-muted uppercase tracking-wider mb-2"
          className="mb-4"
        >
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="z.B. Vorbildliche Hilfsbereitschaft / Störung"
            className="field w-full px-4 py-3 rounded-xl focus:border-amber-400 text-sm"
          />
        </FormField>

        <LessonSlotFields
          enabled={retroactive}
          onEnabledChange={setRetroactive}
          date={retroDate}
          onDateChange={setRetroDate}
          period={retroPeriod}
          onPeriodChange={setRetroPeriod}
          outsideActiveLesson={outsideLesson}
        />

        <div className="grid grid-cols-2 gap-3">
          <button
            onClick={() => handleIssue('green')}
            disabled={loading || (!note.trim() && !(tagTab === 'green' && selectedTagId))}
            className="h-16 rounded-2xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-positive font-bold flex flex-col items-center justify-center gap-1 active:scale-[0.98] transition disabled:opacity-50"
          >
            <Award className="w-6 h-6 text-positive" />
            <span className="text-sm">Grüne Karte (Lob)</span>
          </button>

          <button
            onClick={() => handleIssue('yellow')}
            disabled={loading || (!note.trim() && !(tagTab === 'yellow' && selectedTagId))}
            className="h-16 rounded-2xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-caution font-bold flex flex-col items-center justify-center gap-1 active:scale-[0.98] transition disabled:opacity-50"
          >
            <AlertTriangle className="w-6 h-6 text-caution" />
            <span className="text-sm">Gelbe Karte (Mahnung)</span>
          </button>
        </div>
    </Dialog>
  );
};
