import type React from 'react';
import { useRef } from 'react';
import { Check, TriangleAlert, X } from 'lucide-react';
import type { TimeoutItem } from '../../app/hooks/useBehaviorData';
import { Dialog, FormField, UnsavedDraftBanner, useDirtyDismissGuard } from '../ui';

const MAX_RESOLUTION_NOTE_LENGTH = 2000;

const TIMEOUT_PRESETS = [
  'Arbeitsauftrag ruhig erledigt',
  'Gespräch geführt',
  'Aufgabe teilweise erledigt',
];

const COOLDOWN_PRESETS = ['Cool-Down beendet', 'Gespräch geführt', 'Arbeitsauftrag ruhig erledigt'];

export interface ResolveTimeoutModalProps {
  target: TimeoutItem;
  note: string;
  onNoteChange: (value: string) => void;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: () => void;
}

export const ResolveTimeoutModal: React.FC<ResolveTimeoutModalProps> = ({
  target,
  note,
  onNoteChange,
  submitting,
  error,
  onClose,
  onSubmit,
}) => {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isCooldown = target.kind === 'cooldown';
  const presets = isCooldown ? COOLDOWN_PRESETS : TIMEOUT_PRESETS;
  const dismissGuard = useDirtyDismissGuard({
    isDirty: note.trim().length > 0,
    onClose,
    disabled: submitting,
    resetKey: target.id,
  });

  const handlePresetClick = (preset: string) => {
    onNoteChange(preset);
    textareaRef.current?.focus();
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitting) {
      onSubmit();
    }
  };

  return (
    <Dialog
      onClose={dismissGuard.requestClose}
      labelledBy="resolve-timeout-modal-title"
      align="center"
      panelClassName="bg-surface-1 border border-hairline rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden"
    >
      <form onSubmit={handleFormSubmit}>
        <div className="px-5 sm:px-6 py-4 border-b border-hairline flex items-center justify-between gap-3">
          <h2 id="resolve-timeout-modal-title" className="text-base font-bold text-on-surface">
            Zurück in die Klasse
          </h2>
          <button
            type="button"
            aria-label="Schließen"
            disabled={submitting}
            onClick={dismissGuard.requestClose}
            className="focus-ring p-1.5 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-muted hover:text-on-surface transition disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-4">
          {/* Pupil / Class / Kind summary strip */}
          <div className="px-3.5 py-2.5 rounded-xl bg-surface-lowest border border-hairline text-sm font-semibold text-on-surface flex items-center gap-2.5">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${isCooldown ? 'bg-info' : 'bg-critical'}`}
              aria-hidden="true"
            />
            <span className="truncate">
              {target.pupil_name} · Klasse {target.class_name} ·{' '}
              {isCooldown ? 'Cool-Down' : 'Time-Out'}
            </span>
          </div>

          {/* Original task assignment / observation */}
          <div className="px-3.5 py-2.5 rounded-xl bg-surface-lowest/70 border border-hairline space-y-1">
            <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-variant">
              {isCooldown ? 'Notiz / Beobachtung:' : 'Arbeitsauftrag:'}
            </div>
            <p className="text-sm text-on-surface leading-relaxed selectable">
              {target.task_assignment}
            </p>
          </div>

          {/* Optional feedback & quick preset chips */}
          <div className="space-y-2">
            <FormField
              label="Rückmeldung aus der Lernwerkstatt (optional)"
              labelClassName="text-xs font-semibold text-on-surface-variant block mb-2"
            >
              {(controlProps) => (
                <div className="space-y-2.5">
                  <fieldset
                    className="flex flex-wrap gap-1.5 border-0 p-0 m-0"
                    aria-label="Schnellauswahl Rückmeldung"
                  >
                    {presets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={submitting}
                        onClick={() => handlePresetClick(preset)}
                        className="pressable focus-ring px-3 py-1 rounded-full bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-on-surface transition disabled:opacity-50"
                      >
                        {preset}
                      </button>
                    ))}
                  </fieldset>
                  <textarea
                    {...controlProps}
                    ref={textareaRef}
                    rows={3}
                    maxLength={MAX_RESOLUTION_NOTE_LENGTH}
                    value={note}
                    disabled={submitting}
                    onChange={(e) => onNoteChange(e.target.value)}
                    placeholder="z. B. Arbeitsauftrag ruhig erledigt…"
                    className="field focus-ring w-full rounded-xl bg-surface-lowest p-3 text-sm text-on-surface placeholder:text-on-surface-muted transition disabled:opacity-60"
                  />
                </div>
              )}
            </FormField>
            <div className="flex justify-end text-2xs text-on-surface-muted tabular">
              {note.length} / {MAX_RESOLUTION_NOTE_LENGTH}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-critical/10 border border-critical/35 px-3.5 py-2.5 flex items-center gap-2 text-sm text-critical-soft"
            >
              <TriangleAlert className="w-4 h-4 text-critical shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          {dismissGuard.confirmingDiscard && (
            <UnsavedDraftBanner
              onCancel={dismissGuard.cancelDiscard}
              onDiscard={dismissGuard.confirmDiscard}
              disabled={submitting}
            />
          )}
        </div>

        <div className="px-5 sm:px-6 py-3.5 bg-surface-0/60 border-t border-hairline flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={dismissGuard.requestClose}
            className="pressable focus-ring px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface-variant hover:text-on-surface text-sm font-semibold transition disabled:opacity-50"
          >
            Abbrechen
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="pressable focus-ring px-4 py-2 rounded-xl bg-positive-dim hover:brightness-110 text-surface-lowest text-sm font-bold inline-flex items-center gap-1.5 transition shadow-sm disabled:opacity-50"
          >
            <Check className="w-4 h-4" aria-hidden="true" />
            <span>{submitting ? 'Wird gespeichert…' : 'Abschließen'}</span>
          </button>
        </div>
      </form>
    </Dialog>
  );
};
