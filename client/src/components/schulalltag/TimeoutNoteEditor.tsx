import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import type { BehaviorTag } from '../../types';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { updateTimeout } from '../../services/api';
import { isRecoverableMutationError } from '../../services/networkErrors';
import { useOptionalToast } from '../Toast';
import { Button } from '../ui/Button';
import {
  COOLDOWN_RESOLUTION_PRESETS,
  TIMEOUT_ASSIGNMENT_PRESETS,
  TIMEOUT_RESOLUTION_PRESETS,
  appendAssignmentPreset,
} from './timeoutPresets';

const LazyBehaviorTagPicker = lazyWithRetry(() =>
  import('../BehaviorTagPicker').then((m) => ({ default: m.BehaviorTagPicker })),
);

const MAX_TEXT_LENGTH = 2000;

export interface TimeoutNoteEditorSavedPayload {
  taskAssignment: string;
  tagId: string | null;
  resolutionNote?: string | null;
}

export interface TimeoutNoteEditorProps {
  timeoutId: string;
  kind?: 'timeout' | 'cooldown';
  status: string;
  taskAssignment: string;
  tagId?: string | null;
  resolutionNote?: string | null;
  behaviorTags?: BehaviorTag[];
  canEdit: boolean;
  isEditing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaved: (updated: TimeoutNoteEditorSavedPayload) => Promise<void> | void;
  /** When true, hides the default read-only trigger button (caller renders its own pencil button). */
  hideReadOnlyTrigger?: boolean;
  /** Optional custom read-only body; if omitted, renders the assignment text with an inline edit button. */
  children?: React.ReactNode;
}

/**
 * Shared inline editor for Time-Out and Cool-Down incidents (assignment, behavior tag,
 * and resolution note on resolved entries), modeled on CardNoteEditor.
 */
export const TimeoutNoteEditor: React.FC<TimeoutNoteEditorProps> = ({
  timeoutId,
  kind = 'timeout',
  status,
  taskAssignment,
  tagId,
  resolutionNote,
  behaviorTags = [],
  canEdit,
  isEditing,
  onStartEdit,
  onCancelEdit,
  onSaved,
  hideReadOnlyTrigger = false,
  children,
}) => {
  const toast = useOptionalToast();
  const isCooldown = kind === 'cooldown';
  const isResolved = status === 'resolved';
  const initialTagId = tagId ?? null;
  const initialResolutionNote = resolutionNote ?? '';

  const [draftTask, setDraftTask] = useState(taskAssignment ?? '');
  const [draftTagId, setDraftTagId] = useState<string | null>(initialTagId);
  const [draftResolutionNote, setDraftResolutionNote] = useState(initialResolutionNote);
  const [saving, setSaving] = useState(false);
  const taskTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const resolutionTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (isEditing) {
      setDraftTask(taskAssignment ?? '');
      setDraftTagId(tagId ?? null);
      setDraftResolutionNote(resolutionNote ?? '');
    }
  }, [isEditing, taskAssignment, tagId, resolutionNote]);

  const persistUpdate = async (
    payload: {
      taskAssignment: string;
      tagId: string | null;
      resolutionNote?: string | null;
    },
  ) => {
    setSaving(true);
    try {
      await updateTimeout(timeoutId, payload);
      await onSaved(payload);
      toast?.success('Time-Out aktualisiert.');
    } catch (e: any) {
      const msg = e?.message || 'Eintrag konnte nicht aktualisiert werden.';
      if (isRecoverableMutationError(e)) {
        toast?.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => void persistUpdate(payload),
          },
        });
      } else {
        toast?.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const trimmedTask = draftTask.trim();
    if (!isCooldown && !trimmedTask && !draftTagId) {
      toast?.error(
        'Für ein Time-Out ist ein Verhaltenstag oder ein konkreter Arbeitsauftrag erforderlich.',
      );
      return;
    }
    if (trimmedTask.length > MAX_TEXT_LENGTH) {
      toast?.error('Der Arbeitsauftrag darf maximal 2000 Zeichen lang sein.');
      return;
    }
    const trimmedResolution = draftResolutionNote.trim();
    if (isResolved && trimmedResolution.length > MAX_TEXT_LENGTH) {
      toast?.error('Die Rückmeldung darf maximal 2000 Zeichen lang sein.');
      return;
    }

    const payload: {
      taskAssignment: string;
      tagId: string | null;
      resolutionNote?: string | null;
    } = {
      taskAssignment: trimmedTask,
      tagId: draftTagId,
    };
    if (isResolved) {
      payload.resolutionNote = trimmedResolution || null;
    }

    await persistUpdate(payload);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onCancelEdit();
    } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSave();
    }
  };

  if (isEditing) {
    const resolutionPresets = isCooldown
      ? COOLDOWN_RESOLUTION_PRESETS
      : TIMEOUT_RESOLUTION_PRESETS;

    return (
      <div
        className="mt-2 rounded-xl bg-surface-lowest border border-hairline-strong p-3 space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        {behaviorTags.length > 0 && (
          <Suspense fallback={null}>
            <LazyBehaviorTagPicker
              compact
              targetType={isCooldown ? 'cooldown' : 'timeout'}
              tags={behaviorTags}
              selectedTagId={draftTagId}
              onSelectTag={setDraftTagId}
            />
          </Suspense>
        )}

        <div className="space-y-2">
          <div className="text-2xs font-bold uppercase tracking-wider text-on-surface-variant">
            {isCooldown ? 'Notiz bearbeiten' : 'Arbeitsauftrag bearbeiten'}
          </div>

          {!isCooldown && (
            <fieldset
              className="flex flex-wrap gap-1.5 border-0 p-0 m-0"
              aria-label="Schnellauswahl Arbeitsauftrag"
            >
              {TIMEOUT_ASSIGNMENT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setDraftTask((prev) => appendAssignmentPreset(prev, preset));
                    taskTextareaRef.current?.focus();
                  }}
                  className="pressable focus-ring px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-2xs font-medium text-on-surface-variant hover:text-on-surface transition disabled:opacity-50"
                >
                  {preset}
                </button>
              ))}
            </fieldset>
          )}

          <textarea
            ref={taskTextareaRef}
            rows={3}
            maxLength={MAX_TEXT_LENGTH}
            autoFocus
            aria-label={isCooldown ? 'Cool-Down Notiz bearbeiten' : 'Arbeitsauftrag bearbeiten'}
            placeholder={
              isCooldown
                ? 'Notiz / Beobachtung (optional)...'
                : 'Arbeitsauftrag oder Aufgaben angeben...'
            }
            value={draftTask}
            onChange={(e) => setDraftTask(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={saving}
            className="field focus-ring w-full rounded-xl bg-surface-1/90 px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-muted transition disabled:opacity-60"
          />
        </div>

        {isResolved && (
          <div className="space-y-2 pt-1 border-t border-hairline">
            <div className="text-2xs font-bold uppercase tracking-wider text-positive">
              Rückmeldung bearbeiten
            </div>
            <fieldset
              className="flex flex-wrap gap-1.5 border-0 p-0 m-0"
              aria-label="Schnellauswahl Rückmeldung"
            >
              {resolutionPresets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setDraftResolutionNote(preset);
                    resolutionTextareaRef.current?.focus();
                  }}
                  className="pressable focus-ring px-2.5 py-1 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-2xs font-medium text-on-surface-variant hover:text-on-surface transition disabled:opacity-50"
                >
                  {preset}
                </button>
              ))}
            </fieldset>
            <textarea
              ref={resolutionTextareaRef}
              rows={2}
              maxLength={MAX_TEXT_LENGTH}
              aria-label="Rückmeldung bearbeiten"
              placeholder="Rückmeldung aus der Lernwerkstatt (optional)..."
              value={draftResolutionNote}
              onChange={(e) => setDraftResolutionNote(e.target.value)}
              onKeyDown={handleKeyDown}
              disabled={saving}
              className="field focus-ring w-full rounded-xl bg-surface-1/90 px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-muted transition disabled:opacity-60"
            />
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancelEdit}
            disabled={saving}
            className="focus-ring inline-flex items-center gap-1 rounded-xl bg-surface-2 px-3 py-1.5 text-xs font-semibold text-on-surface-variant transition hover:bg-surface-3 hover:text-on-surface disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Abbrechen</span>
          </button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void handleSave()}
            disabled={saving || (!isCooldown && !draftTask.trim() && !draftTagId)}
            className="min-h-0 gap-1 px-3.5 py-1.5 text-xs"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{saving ? 'Speichere...' : 'Speichern'}</span>
          </Button>
        </div>
      </div>
    );
  }

  if (children) {
    return <>{children}</>;
  }

  return (
    <div className="flex items-start justify-between gap-2">
      <p className="text-sm text-on-surface leading-relaxed selectable break-words flex-1">
        &bdquo;{taskAssignment}&ldquo;
      </p>
      {canEdit && !hideReadOnlyTrigger && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStartEdit();
          }}
          className="focus-ring pressable shrink-0 p-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-3 transition"
          title="Eintrag bearbeiten"
          aria-label="Eintrag bearbeiten"
        >
          <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
      )}
    </div>
  );
};
