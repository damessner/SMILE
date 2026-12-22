import React, { useEffect, useState } from 'react';
import {
  ChevronRight,
  Clock,
  ShieldAlert,
  ShieldAlert as ShieldAlertIcon,
  Snowflake,
  X,
} from 'lucide-react';
import { Button, Dialog, FormField, UnsavedDraftBanner, useDirtyDismissGuard } from '../ui';
import { BehaviorTagPicker } from '../BehaviorTagPicker';
import type { BehaviorTag } from '../../types';

import {
  RETROACTIVE_TIMEOUT_DAYS,
  localDateKey,
  earliestRetroactiveDateKey,
  lessonStatusAt,
} from './dateHelpers';
import { LessonSlotFields } from './LessonSlotFields';

export { RETROACTIVE_TIMEOUT_DAYS, localDateKey, earliestRetroactiveDateKey };

export interface CardModalRecipient {
  pupilId: number;
  pupilName: string;
  classId: number;
  className: string;
}

export interface ActiveCardModalState {
  cardType: 'green' | 'yellow';
  targets: CardModalRecipient[];
}

export interface RedCardTargetState {
  pupilId: number;
  pupilName: string;
  classId: number;
  className: string;
  deductions: Array<{
    label: string;
    currentRank: 'Lehrling' | 'Geselle' | 'Meister';
    demotedRank: 'Lehrling' | 'Geselle';
  }>;
  pendingNote: string | null;
}

export interface TimeoutTargetState {
  pupilId: number;
  pupilName: string;
  kind: 'timeout' | 'cooldown';
  classId: number;
  className: string;
  defaultRetroPeriod?: number;
}

export interface CardConfirmPayload {
  note: string;
  tagId: string | null;
  retroactive?: boolean;
  retroDate?: string;
  retroPeriod?: number;
}

export interface RedCardConfirmPayload {
  note: string;
  tagId: string | null;
  retroactive?: boolean;
  retroDate?: string;
  retroPeriod?: number;
}

export interface TimeoutConfirmPayload {
  task: string;
  tagId: string | null;
  retroactive: boolean;
  retroDate: string;
  retroPeriod: number;
}

export interface ReleaseTimeoutTargetState {
  id: string;
  pupilName: string;
  className: string;
  kind: 'timeout' | 'cooldown';
  taskAssignment: string;
}

interface SchulalltagActionSheetsProps {
  behaviorTags?: BehaviorTag[];
  canManageTags?: boolean;
  onManageTags?: () => void;
  activeCardModal: ActiveCardModalState | null;
  onCloseCardModal: () => void;
  submittingCard: boolean;
  onConfirmCard: (payload: CardConfirmPayload) => void;
  redCardTarget: RedCardTargetState | null;
  onCloseRedCard: () => void;
  submittingRedCard: boolean;
  onConfirmRedCard: (payload: RedCardConfirmPayload) => void;
  timeoutTarget: TimeoutTargetState | null;
  onCloseTimeout: () => void;
  submittingTimeout: boolean;
  onConfirmTimeout: (payload: TimeoutConfirmPayload) => void;
  releaseTarget?: ReleaseTimeoutTargetState | null;
  onCloseRelease?: () => void;
  releaseNote?: string;
  onReleaseNoteChange?: (value: string) => void;
  submittingRelease?: boolean;
  onConfirmRelease?: () => void;
}

/**
 * Modal action sheets for issuing green/yellow cards, red cards (two-step confirmation),
 * and Lernwerkstatt time-out / cool-down entries in the Schulalltag view.
 */
export const SchulalltagActionSheets: React.FC<SchulalltagActionSheetsProps> = ({
  behaviorTags = [],
  canManageTags = false,
  onManageTags,
  activeCardModal,
  onCloseCardModal,
  submittingCard,
  onConfirmCard,
  redCardTarget,
  onCloseRedCard,
  submittingRedCard,
  onConfirmRedCard,
  timeoutTarget,
  onCloseTimeout,
  submittingTimeout,
  onConfirmTimeout,
  releaseTarget = null,
  onCloseRelease,
  releaseNote = '',
  onReleaseNoteChange,
  submittingRelease = false,
  onConfirmRelease,
}) => {
  // Local draft state for green/yellow card modal
  const [cardNote, setCardNote] = useState('');
  const [cardTagId, setCardTagId] = useState<string | null>(null);
  const [cardRetroactive, setCardRetroactive] = useState(false);
  const [cardRetroDate, setCardRetroDate] = useState(() => localDateKey());
  const [cardRetroPeriod, setCardRetroPeriod] = useState(1);
  const [cardOutsideLesson, setCardOutsideLesson] = useState(false);

  // Local draft state for 2-step red card modal
  const [redCardStep, setRedCardStep] = useState<1 | 2>(1);
  const [redCardNote, setRedCardNote] = useState('');
  const [redCardTagId, setRedCardTagId] = useState<string | null>(null);
  const [redCardRetroactive, setRedCardRetroactive] = useState(false);
  const [redCardRetroDate, setRedCardRetroDate] = useState(() => localDateKey());
  const [redCardRetroPeriod, setRedCardRetroPeriod] = useState(1);
  const [redCardOutsideLesson, setRedCardOutsideLesson] = useState(false);

  // Local draft state for Time-Out / Cool-Down modal
  const [timeoutTask, setTimeoutTask] = useState('');
  const [timeoutTagId, setTimeoutTagId] = useState<string | null>(null);
  const [timeoutRetroactive, setTimeoutRetroactive] = useState(false);
  const [timeoutRetroDate, setTimeoutRetroDate] = useState(() => localDateKey());
  const [timeoutRetroPeriod, setTimeoutRetroPeriod] = useState(
    () => timeoutTarget?.defaultRetroPeriod ?? 1,
  );

  useEffect(() => {
    if (!activeCardModal) return;
    const status = lessonStatusAt();
    setCardNote('');
    setCardTagId(null);
    setCardOutsideLesson(!status.inActiveLesson);
    setCardRetroactive(!status.inActiveLesson);
    setCardRetroDate(status.suggestedDate);
    setCardRetroPeriod(status.suggestedPeriod);
  }, [activeCardModal]);

  useEffect(() => {
    if (!redCardTarget) return;
    const status = lessonStatusAt();
    setRedCardStep(1);
    setRedCardNote('');
    setRedCardTagId(null);
    setRedCardOutsideLesson(!status.inActiveLesson);
    setRedCardRetroactive(!status.inActiveLesson);
    setRedCardRetroDate(status.suggestedDate);
    setRedCardRetroPeriod(status.suggestedPeriod);
  }, [redCardTarget]);

  useEffect(() => {
    if (!timeoutTarget) return;
    setTimeoutTask('');
    setTimeoutTagId(null);
    setTimeoutRetroactive(false);
    setTimeoutRetroDate(localDateKey());
    setTimeoutRetroPeriod(timeoutTarget.defaultRetroPeriod ?? 1);
  }, [timeoutTarget]);

  const cardDismissGuard = useDirtyDismissGuard({
    isDirty: cardNote.trim().length > 0,
    onClose: onCloseCardModal,
    disabled: submittingCard,
    resetKey: activeCardModal,
  });

  const redCardDismissGuard = useDirtyDismissGuard({
    isDirty: redCardNote.trim().length > 0,
    onClose: onCloseRedCard,
    disabled: submittingRedCard,
    resetKey: redCardTarget,
  });

  const timeoutDismissGuard = useDirtyDismissGuard({
    isDirty: timeoutTask.trim().length > 0,
    onClose: onCloseTimeout,
    disabled: submittingTimeout,
    resetKey: timeoutTarget,
  });

  const releaseDismissGuard = useDirtyDismissGuard({
    isDirty: releaseNote.trim().length > 0,
    onClose: () => onCloseRelease?.(),
    disabled: submittingRelease,
    resetKey: releaseTarget,
  });

  return (
    <>
      {/* Modal: Standard Card Issue with Note (Green or Yellow) */}
      {activeCardModal && (
        <Dialog
          onClose={cardDismissGuard.requestClose}
          labelledBy="schulalltag-card-modal-title"
          align="sheet"
          panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-lg p-4 sm:p-6 shadow-lg"
        >
          <div className="flex items-center justify-between pb-3 border-b border-hairline mb-4">
            <h2 id="schulalltag-card-modal-title" className="font-bold text-on-surface text-base flex items-center gap-2">
              <span>
                {activeCardModal.cardType === 'green' ? '★ Grüne Karte' : '▲ Gelbe Karte'}{' '}
                {activeCardModal.targets.length > 1
                  ? `an ${activeCardModal.targets.length} Schüler*innen vergeben`
                  : 'vergeben'}
              </span>
            </h2>
            <button
              type="button"
              aria-label="Schließen"
              disabled={submittingCard}
              onClick={cardDismissGuard.requestClose}
              className="p-1.5 text-on-surface-muted hover:text-on-surface rounded-xl bg-surface-2 transition disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {activeCardModal.targets.length === 1 ? (
            <p className="text-sm text-on-surface-variant mb-3">
              Für Schüler*in:{' '}
              <strong className="text-on-surface">{activeCardModal.targets[0]!.pupilName}</strong>{' '}
              (Klasse {activeCardModal.targets[0]!.className})
            </p>
          ) : (
            <div className="mb-3 rounded-2xl bg-surface-0/70 border border-hairline p-3 space-y-2">
              <div className="flex items-center justify-between gap-2 text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
                <span>Empfänger*innen ({activeCardModal.targets.length})</span>
                <span>
                  {Array.from(new Set(activeCardModal.targets.map((t) => t.className)))
                    .map((name) => `Klasse ${name}`)
                    .join(', ')}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {activeCardModal.targets.slice(0, 8).map((recipient) => (
                  <span
                    key={recipient.pupilId}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-surface-2 border border-hairline-strong text-2xs font-semibold text-on-surface"
                  >
                    <span>{recipient.pupilName}</span>
                    {new Set(activeCardModal.targets.map((t) => t.classId)).size > 1 && (
                      <span className="text-on-surface-muted">({recipient.className})</span>
                    )}
                  </span>
                ))}
                {activeCardModal.targets.length > 8 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-surface-2/70 border border-hairline-strong text-2xs font-bold text-on-surface-variant">
                    +{activeCardModal.targets.length - 8} weitere
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="mb-4">
            <BehaviorTagPicker
              targetType={activeCardModal.cardType}
              tags={behaviorTags}
              selectedTagId={cardTagId}
              onSelectTag={setCardTagId}
              canManage={canManageTags}
              onManageTags={onManageTags}
            />
          </div>

          <FormField
            label={
              activeCardModal.targets.length > 1
                ? 'Gemeinsame Begründung / Freitext-Notiz (zwingend erforderlich)'
                : 'Begründung / Freitext-Notiz (zwingend erforderlich)'
            }
            labelClassName="text-2xs font-bold text-on-surface-muted uppercase block mb-1"
            className="mb-4"
            required
          >
            <textarea
              rows={3}
              value={cardNote}
              onChange={(e) => setCardNote(e.target.value)}
              placeholder={
                activeCardModal.cardType === 'green'
                  ? 'z.B. Vorbildliches Engagement, herausragende Mitarbeit...'
                  : 'z.B. Wiederholte Störung, Hausübung unvollständig...'
              }
              className="field w-full p-3 rounded-2xl bg-surface-0 text-sm focus:border-amber-400"
            />
          </FormField>

          <LessonSlotFields
            enabled={cardRetroactive}
            onEnabledChange={setCardRetroactive}
            date={cardRetroDate}
            onDateChange={setCardRetroDate}
            period={cardRetroPeriod}
            onPeriodChange={setCardRetroPeriod}
            outsideActiveLesson={cardOutsideLesson}
          />

          {cardDismissGuard.confirmingDiscard && (
            <UnsavedDraftBanner
              onCancel={cardDismissGuard.cancelDiscard}
              onDiscard={cardDismissGuard.confirmDiscard}
              disabled={submittingCard}
              className="mb-4"
            />
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={submittingCard}
              onClick={cardDismissGuard.requestClose}
              className="px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
            >
              Abbrechen
            </button>
            <Button
              variant={activeCardModal.cardType === 'green' ? 'success' : 'primary'}
              size="sm"
              onClick={() =>
                onConfirmCard({
                  note: cardNote,
                  tagId: cardTagId,
                  retroactive: cardRetroactive,
                  retroDate: cardRetroDate,
                  retroPeriod: cardRetroPeriod,
                })
              }
              disabled={submittingCard || !cardNote.trim()}
              className="rounded-xl px-4 py-2"
            >
              {submittingCard
                ? 'Speichere...'
                : activeCardModal.targets.length > 1
                  ? `${activeCardModal.targets.length} Karten vergeben`
                  : 'Karte jetzt vergeben'}
            </Button>
          </div>
        </Dialog>
      )}

      {/* Two-Step Security Modal: ROTE KARTE (Instant Rank Loss) */}
      {redCardTarget && (
        <Dialog
          onClose={redCardDismissGuard.requestClose}
          labelledBy="schulalltag-redcard-modal-title"
          align="sheet"
          panelClassName="bg-surface-1 border-2 border-rose-500/60 rounded-3xl w-full max-w-lg p-4 sm:p-6 shadow-lg"
        >
          {/* Modal Header */}
          <div className="flex items-center justify-between pb-3 border-b border-rose-500/20 mb-4">
            <div className="flex items-center gap-2.5 text-critical">
              <ShieldAlert className="w-5 h-5 shrink-0 animate-bounce" />
              <h2 id="schulalltag-redcard-modal-title" className="font-bold text-on-surface text-base">
                {redCardStep === 1
                  ? 'Sicherheitswarnung: Rote Karte (Sofortiger Rangverlust)'
                  : 'Schritt 2: Vorfallsbeschreibung erfassen'}
              </h2>
            </div>
            <button
              type="button"
              aria-label="Schließen"
              disabled={submittingRedCard}
              onClick={redCardDismissGuard.requestClose}
              className="p-1.5 text-on-surface-muted hover:text-on-surface rounded-xl bg-surface-2 transition disabled:opacity-40"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Step 1: Warning & Confirmation */}
          {redCardStep === 1 && (
            <div className="space-y-4">
              <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-4 text-sm text-critical space-y-2">
                <p className="text-sm font-bold text-critical">
                  Möchten Sie dem Schüler {redCardTarget.pupilName} wirklich eine Rote Karte geben?
                </p>
                <p className="text-on-surface-variant leading-relaxed">
                  Eine <strong className="text-critical">Rote Karte</strong> führt zu einem <strong>sofortigen Rangverlust</strong>.
                  Der Schüler wird je Fach um eine Rangstufe degradiert:
                </p>
                <div className="flex flex-col gap-2 pt-2 font-bold text-sm">
                  {redCardTarget.deductions.map((d) => (
                    <span key={d.label} className="flex items-center gap-1.5">
                      <span className="px-3 py-1 rounded-xl bg-surface-2 border border-hairline-strong text-on-surface-variant">
                        {d.label}: {d.currentRank}
                      </span>
                      <span className="text-critical">➔</span>
                      <span className="px-3 py-1 rounded-xl bg-rose-500/30 border border-rose-500/60 text-critical">
                        {d.demotedRank}
                      </span>
                    </span>
                  ))}
                </div>
                {redCardTarget.deductions.length === 0 && !redCardTarget.pendingNote && (
                  <p className="text-on-surface-muted text-sm">
                    Die Rote Karte zählt als Rangverlust. Die betroffenen Fächer
                    werden beim Laden der Klasse berechnet.
                  </p>
                )}
                {redCardTarget.pendingNote && (
                  <p className="text-on-surface-muted text-sm pt-1">{redCardTarget.pendingNote}</p>
                )}
              </div>

              <p className="text-sm text-on-surface-muted">
                Im nächsten Schritt müssen Sie zwingend beschreiben, was genau vorgefallen ist, bevor die Rote Karte im System gespeichert wird.
              </p>

              {redCardDismissGuard.confirmingDiscard && (
                <UnsavedDraftBanner
                  onCancel={redCardDismissGuard.cancelDiscard}
                  onDiscard={redCardDismissGuard.confirmDiscard}
                  disabled={submittingRedCard}
                />
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submittingRedCard}
                  onClick={redCardDismissGuard.requestClose}
                  className="px-4 py-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
                >
                  Abbrechen
                </button>
                <Button
                  variant="danger"
                  onClick={() => setRedCardStep(2)}
                  className="px-5 py-2.5 gap-1.5"
                >
                  <span>Ja, weiter zur Vorfallsbeschreibung</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          )}

          {/* Step 2: Mandatory Incident Description */}
          {redCardStep === 2 && (
            <div className="space-y-4">
              <div className="text-sm text-on-surface-variant space-y-1.5">
                Schüler*in: <strong className="text-on-surface">{redCardTarget.pupilName}</strong> (Klasse {redCardTarget.className})
                {redCardTarget.deductions.length > 0 && (
                  <>
                    <span className="block text-critical font-bold">Degradierung:</span>
                    <span className="flex flex-col gap-1.5 font-bold">
                      {redCardTarget.deductions.map((d) => (
                        <span key={d.label} className="text-on-surface">
                          {d.label}: {d.currentRank} ➔ {d.demotedRank}
                        </span>
                      ))}
                    </span>
                  </>
                )}
                {redCardTarget.pendingNote && (
                  <span className="block text-on-surface-muted font-normal">{redCardTarget.pendingNote}</span>
                )}
              </div>

              <BehaviorTagPicker
                targetType="red"
                tags={behaviorTags}
                selectedTagId={redCardTagId}
                onSelectTag={setRedCardTagId}
                canManage={canManageTags}
                onManageTags={onManageTags}
              />

              <FormField
                label="Was ist passiert? Freitext-Vorfallsbeschreibung (zwingend erforderlich):"
                labelClassName="text-2xs font-bold uppercase text-critical block mb-1.5"
                className=""
                required
              >
                <textarea
                  rows={4}
                  value={redCardNote}
                  onChange={(e) => setRedCardNote(e.target.value)}
                  placeholder="Beschreiben Sie präzise und sachlich den Vorfall..."
                  className="field w-full p-3.5 rounded-2xl bg-surface-0 border-critical text-sm focus:border-rose-400 focus-ring"
                />
              </FormField>

              <LessonSlotFields
                enabled={redCardRetroactive}
                onEnabledChange={setRedCardRetroactive}
                date={redCardRetroDate}
                onDateChange={setRedCardRetroDate}
                period={redCardRetroPeriod}
                onPeriodChange={setRedCardRetroPeriod}
                outsideActiveLesson={redCardOutsideLesson}
              />

              {redCardDismissGuard.confirmingDiscard && (
                <UnsavedDraftBanner
                  onCancel={redCardDismissGuard.cancelDiscard}
                  onDiscard={redCardDismissGuard.confirmDiscard}
                  disabled={submittingRedCard}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                <button
                  type="button"
                  disabled={submittingRedCard}
                  onClick={() => setRedCardStep(1)}
                  className="px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
                >
                  Zurück
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={submittingRedCard}
                    onClick={redCardDismissGuard.requestClose}
                    className="px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-muted text-sm font-bold transition disabled:opacity-40"
                  >
                    Abbrechen
                  </button>
                  <Button
                    variant="danger"
                    onClick={() =>
                      onConfirmRedCard({
                        note: redCardNote,
                        tagId: redCardTagId,
                        retroactive: redCardRetroactive,
                        retroDate: redCardRetroDate,
                        retroPeriod: redCardRetroPeriod,
                      })
                    }
                    disabled={submittingRedCard || !redCardNote.trim()}
                    className="px-5 py-2.5 gap-1.5"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>{submittingRedCard ? 'Speichere...' : 'Rote Karte & Degradierung bestätigen'}</span>
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Dialog>
      )}

      {/* Modal: Time-Out or consequence-free Cool-Down */}
      {timeoutTarget && (() => {
        const isCooldown = timeoutTarget.kind === 'cooldown';
        return (
          <Dialog
            onClose={timeoutDismissGuard.requestClose}
            labelledBy="schulalltag-timeout-modal-title"
            align="sheet"
            panelClassName={`bg-surface-1 border-2 ${isCooldown ? 'border-sky-500/60' : 'border-amber-500/60'} rounded-3xl w-full max-w-lg p-4 sm:p-6 shadow-lg`}
          >
            <div className={`flex items-center justify-between pb-3 border-b ${isCooldown ? 'border-sky-500/20' : 'border-amber-500/20'} mb-4`}>
              <div className={`flex items-center gap-2 ${isCooldown ? 'text-info' : 'text-caution'}`}>
                {isCooldown ? (
                  <Snowflake className="w-5 h-5 shrink-0" />
                ) : (
                  <Clock className="w-5 h-5 shrink-0 animate-pulse" />
                )}
                <h2 id="schulalltag-timeout-modal-title" className="font-bold text-on-surface text-base">
                  {isCooldown
                    ? 'Cool-Down (Lernwerkstatt) – kein Rangverlust'
                    : 'Schüler*in ins Time-Out (Lernwerkstatt) schicken'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Schließen"
                disabled={submittingTimeout}
                onClick={timeoutDismissGuard.requestClose}
                className="p-1.5 text-on-surface-muted hover:text-on-surface rounded-xl bg-surface-2 transition disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className={`${isCooldown ? 'bg-sky-500/10 border-sky-500/30 text-info' : 'bg-amber-500/10 border-amber-500/30 text-caution'} border rounded-2xl p-3.5 text-sm`}>
                <p className={`font-bold ${isCooldown ? 'text-info' : 'text-caution'} mb-1`}>
                  {isCooldown ? (
                    <Snowflake className="w-5 h-5 inline align-text-bottom" aria-hidden="true" />
                  ) : (
                    <ShieldAlertIcon className="w-5 h-5 inline align-text-bottom" aria-hidden="true" />
                  )}{' '}
                  {isCooldown ? 'Cool-Down für' : 'Disziplinäres Time-Out für'} {timeoutTarget.pupilName} (Klasse {timeoutTarget.className})
                </p>
                <p className="text-on-surface-variant leading-relaxed">
                  {isCooldown
                    ? 'Der Schüler wird zur Beruhigung in die Lernwerkstatt geschickt. Es gibt keine Rote Karte, keinen Rangverlust und keine Eskalationsstufe. Eine Notiz ist optional.'
                    : timeoutRetroactive
                      ? 'Dieses Time-Out wird nachträglich für die gewählte Stunde erfasst. Es ist eine eigenständige Konsequenz; eine Rote Karte wird dadurch nicht ausgestellt.'
                      : 'Dieses Time-Out ist eine eigenständige Konsequenz. Es wird keine Rote Karte ausgestellt; eine Rote Karte würde den Rang separat senken.'}
                </p>
              </div>

              {!isCooldown && (
                <div className="rounded-2xl border border-hairline-strong bg-surface-0/40 p-3.5 space-y-3">
                  <label className="flex items-center gap-2 text-sm font-bold text-on-surface">
                    <input
                      type="checkbox"
                      checked={timeoutRetroactive}
                      onChange={(event) => setTimeoutRetroactive(event.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Time-Out nachträglich erfassen (vergangene Stunde)
                  </label>
                  {timeoutRetroactive && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <FormField
                          label="Datum"
                          labelClassName="mb-1 block text-2xs font-bold uppercase text-on-surface-muted"
                          className=""
                        >
                          <input
                            type="date"
                            value={timeoutRetroDate}
                            min={earliestRetroactiveDateKey()}
                            max={localDateKey()}
                            onChange={(event) => setTimeoutRetroDate(event.target.value)}
                            className="field min-h-[42px] w-full rounded-xl bg-surface-0 px-2 text-sm focus:border-amber-400"
                          />
                        </FormField>
                        <FormField
                          label="Schulstunde"
                          labelClassName="mb-1 block text-2xs font-bold uppercase text-on-surface-muted"
                          className=""
                        >
                          <select
                            value={timeoutRetroPeriod}
                            onChange={(event) => setTimeoutRetroPeriod(Number(event.target.value))}
                            className="field min-h-[42px] w-full rounded-xl bg-surface-0 px-2 text-sm focus:border-amber-400"
                          >
                            {Array.from({ length: 10 }, (_, index) => index + 1).map((period) => (
                              <option key={period} value={period}>
                                {period}. Stunde
                              </option>
                            ))}
                          </select>
                        </FormField>
                      </div>
                      <p className="text-2xs leading-relaxed text-on-surface-muted">
                        Nur die letzten {RETROACTIVE_TIMEOUT_DAYS} Tage. Der Eintrag wird als
                        bereits beendet gespeichert und erscheint nicht als aktiver
                        Lernwerkstatt-Aufenthalt.
                      </p>
                    </>
                  )}
                </div>
              )}

              <BehaviorTagPicker
                targetType={isCooldown ? 'cooldown' : 'timeout'}
                tags={behaviorTags}
                selectedTagId={timeoutTagId}
                onSelectTag={setTimeoutTagId}
                canManage={canManageTags}
                onManageTags={onManageTags}
              />

              <FormField
                label={
                  isCooldown
                    ? 'Notiz / Beobachtung (optional):'
                    : timeoutTagId
                      ? 'Arbeitsauftrag / Zusatznotiz (optional bei gewähltem Tag):'
                      : 'Arbeitsauftrag für das Time-Out (zwingend erforderlich):'
                }
                labelClassName={`text-2xs font-bold uppercase ${isCooldown ? 'text-info' : 'text-caution'} block mb-1.5`}
                hint={
                  !isCooldown && timeoutTask.trim().length === 0 && !timeoutTagId
                    ? '* Bitte wählen Sie einen Verhaltenstag oder geben Sie einen Arbeitsauftrag an.'
                    : undefined
                }
                hintClassName="text-2xs text-caution mt-1 block"
                className=""
                required={!isCooldown && !timeoutTagId}
              >
                <textarea
                  rows={4}
                  value={timeoutTask}
                  onChange={(e) => setTimeoutTask(e.target.value)}
                  placeholder={
                    isCooldown
                      ? 'z.B. Kurze Auszeit zur Beruhigung, kurze Beobachtung...'
                      : 'Geben Sie hier die Aufgaben oder Arbeitsblätter an, die der Schüler in der Lernwerkstatt bearbeiten muss...'
                  }
                  className={`field w-full p-3.5 rounded-2xl bg-surface-0 ${isCooldown ? 'border-info focus:border-sky-400' : 'border-accent focus:border-amber-400'} text-sm focus-ring`}
                />
              </FormField>

              {timeoutDismissGuard.confirmingDiscard && (
                <UnsavedDraftBanner
                  onCancel={timeoutDismissGuard.cancelDiscard}
                  onDiscard={timeoutDismissGuard.confirmDiscard}
                  disabled={submittingTimeout}
                />
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={submittingTimeout}
                  onClick={timeoutDismissGuard.requestClose}
                  className="px-4 py-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
                >
                  Abbrechen
                </button>
                <Button
                  variant={isCooldown ? 'info' : 'danger'}
                  onClick={() =>
                    onConfirmTimeout({
                      task: timeoutTask,
                      tagId: timeoutTagId,
                      retroactive: timeoutRetroactive,
                      retroDate: timeoutRetroDate,
                      retroPeriod: timeoutRetroPeriod,
                    })
                  }
                  disabled={
                    submittingTimeout ||
                    (!isCooldown && !timeoutTask.trim() && !timeoutTagId) ||
                    (!isCooldown && timeoutRetroactive && (!timeoutRetroDate || !timeoutRetroPeriod))
                  }
                  className="px-5 py-2.5 gap-1.5"
                >
                  {isCooldown ? <Snowflake className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                  <span>
                    {submittingTimeout
                      ? 'Übermittle...'
                      : isCooldown
                        ? 'Cool-Down senden'
                        : timeoutRetroactive
                          ? 'Time-Out nachtragen'
                          : 'Ins Time-Out schicken'}
                  </span>
                </Button>
              </div>
            </div>
          </Dialog>
        );
      })()}

      {/* Modal: Release pupil back to class from Lernwerkstatt with optional feedback */}
      {releaseTarget && onCloseRelease && onConfirmRelease && (() => {
        const isCooldown = releaseTarget.kind === 'cooldown';
        return (
          <Dialog
            onClose={releaseDismissGuard.requestClose}
            labelledBy="schulalltag-release-modal-title"
            align="sheet"
            panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-lg p-4 sm:p-6 shadow-lg"
          >
            <div className="flex items-center justify-between pb-3 border-b border-hairline mb-4">
              <h2 id="schulalltag-release-modal-title" className="font-bold text-on-surface text-base">
                Zurück in die Klasse
              </h2>
              <button
                type="button"
                aria-label="Schließen"
                disabled={submittingRelease}
                onClick={releaseDismissGuard.requestClose}
                className="p-1.5 text-on-surface-muted hover:text-on-surface rounded-xl bg-surface-2 transition disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div className="rounded-2xl bg-surface-0/70 border border-hairline p-3.5 space-y-1">
                <p className={`text-sm font-bold ${isCooldown ? 'text-info' : 'text-accent'}`}>
                  {releaseTarget.pupilName} · Klasse {releaseTarget.className} ·{' '}
                  {isCooldown ? 'Cool-Down' : 'Time-Out'}
                </p>
                {releaseTarget.taskAssignment.trim().length > 0 && (
                  <p className="text-sm text-on-surface-variant">
                    {isCooldown ? 'Notiz:' : 'Arbeitsauftrag:'}{' '}
                    <span className="text-on-surface">{releaseTarget.taskAssignment}</span>
                  </p>
                )}
              </div>

              <div>
                <FormField
                  label="Rückmeldung aus der Lernwerkstatt (optional)"
                  labelClassName="text-sm font-semibold text-on-surface block mb-1.5"
                  className=""
                >
                  <textarea
                    rows={4}
                    maxLength={2000}
                    value={releaseNote}
                    onChange={(e) => onReleaseNoteChange?.(e.target.value)}
                    placeholder="z. B. Arbeitsauftrag ruhig erledigt…"
                    className="field w-full p-3.5 rounded-2xl bg-surface-0 text-sm text-on-surface placeholder:text-on-surface-muted focus:border-accent focus-ring resize-none"
                  />
                </FormField>
                <div className="flex justify-end mt-1">
                  <span className="text-2xs text-on-surface-muted tabular">
                    {releaseNote.length} / 2000
                  </span>
                </div>
              </div>

              {releaseDismissGuard.confirmingDiscard && (
                <UnsavedDraftBanner
                  onCancel={releaseDismissGuard.cancelDiscard}
                  onDiscard={releaseDismissGuard.confirmDiscard}
                  disabled={submittingRelease}
                />
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submittingRelease}
                  onClick={releaseDismissGuard.requestClose}
                  className="px-4 py-2.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant text-sm font-bold transition disabled:opacity-40"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  disabled={submittingRelease}
                  onClick={onConfirmRelease}
                  className="px-5 py-2.5 rounded-xl bg-positive-dim hover:brightness-110 text-surface-lowest font-bold text-sm transition shadow-sm disabled:opacity-40"
                >
                  {submittingRelease ? 'Speichere...' : 'Zurück schicken'}
                </button>
              </div>
            </div>
          </Dialog>
        );
      })()}
    </>
  );
};
