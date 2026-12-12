import React, { Suspense, useEffect, useState } from 'react';
import { Check, Pencil, Plus, X } from 'lucide-react';
import type { BehaviorTag, User } from '../../types';
import { lazyWithRetry } from '../../lib/lazyWithRetry';
import { updateCardNote } from '../../services/api';
import { isBrowserOffline, isRecoverableMutationError } from '../../services/networkErrors';
import { offlineOutbox } from '../../services/offlineOutbox';
import { useToast } from '../Toast';

const LazyBehaviorTagPicker = lazyWithRetry(() =>
  import('../BehaviorTagPicker').then((m) => ({ default: m.BehaviorTagPicker })),
);

export type EditableCardType = 'green' | 'yellow' | 'red' | 'cooldown';

/** Matches the server rule on PUT /api/cards/:id/note. */
export function canEditCardNote(
  card: { teacher_id?: number | null },
  user: User,
  isKv?: boolean,
): boolean {
  if (user.viewAs === true) return false;
  if (user.role === 'admin' || user.role === 'head_teacher' || isKv === true) {
    return true;
  }
  return user.teacherId != null && card.teacher_id != null && card.teacher_id === user.teacherId;
}

interface CardNoteEditorProps {
  cardId: string;
  cardType: EditableCardType;
  note?: string | null;
  tagId?: string | null;
  behaviorTags?: BehaviorTag[];
  hasTag?: boolean;
  canEdit: boolean;
  isEditing: boolean;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaved: (updatedNote: string | null, updatedTagId?: string | null) => Promise<void> | void;
  emptyLabel?: string;
}

/**
 * Shared inline note display & editor used on behaviour cards in Schulalltag and PupilProfileModal.
 */
export const CardNoteEditor: React.FC<CardNoteEditorProps> = ({
  cardId,
  cardType,
  note,
  tagId,
  behaviorTags = [],
  hasTag = false,
  canEdit,
  isEditing,
  onStartEdit,
  onCancelEdit,
  onSaved,
  emptyLabel = '(Keine Notiz)',
}) => {
  const toast = useToast();
  const initialTagId = tagId ?? null;
  const [draft, setDraft] = useState(note ?? '');
  const [draftTagId, setDraftTagId] = useState<string | null>(initialTagId);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isEditing) {
      setDraft(note ?? '');
      setDraftTagId(tagId ?? null);
    }
  }, [isEditing, note, tagId]);

  const persistNote = async (
    nextNote: string | null,
    nextTagId: string | null,
    tagChanged: boolean,
  ) => {
    const saveCall = () =>
      tagChanged
        ? updateCardNote(cardId, nextNote, nextTagId)
        : updateCardNote(cardId, nextNote);
    const savedTagArg = tagChanged ? nextTagId : undefined;

    if (isBrowserOffline()) {
      offlineOutbox.enqueue({
        kind: 'note',
        label: 'Kartennotiz aktualisieren',
        path: `/cards/${cardId}/note`,
        execute: saveCall,
        onSuccess: async () => {
          await onSaved(nextNote, savedTagArg);
        },
      });
      onCancelEdit();
      toast.info('Notiz in Warteschlange gespeichert.');
      return;
    }

    setSaving(true);
    try {
      await saveCall();
      await onSaved(nextNote, savedTagArg);
      toast.success('Notiz gespeichert.');
    } catch (e: any) {
      const msg = e?.message || 'Notiz konnte nicht gespeichert werden.';
      if (isRecoverableMutationError(e)) {
        toast.error(msg, {
          action: {
            label: 'Erneut versuchen',
            icon: 'retry',
            onClick: () => persistNote(nextNote, nextTagId, tagChanged),
          },
        });
      } else {
        toast.error(msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSave = async () => {
    const trimmed = draft.trim();
    const hasEffectiveTag = draftTagId !== null || (tagId == null && hasTag);
    if (cardType === 'red' && !trimmed && !hasEffectiveTag) {
      toast.error(
        'Für eine Rote Karte ist ein Verhaltenstag oder eine Begründung / Vorfallsbeschreibung zwingend erforderlich.',
      );
      return;
    }

    const nextNote = trimmed || null;
    const tagChanged = draftTagId !== initialTagId;
    await persistNote(nextNote, draftTagId, tagChanged);
  };

  if (isEditing) {
    return (
      <div
        className="mt-2 space-y-2.5"
        onClick={(e) => e.stopPropagation()}
      >
        {behaviorTags.length > 0 && (
          <Suspense fallback={null}>
            <LazyBehaviorTagPicker
              compact
              targetType={cardType}
              tags={behaviorTags}
              selectedTagId={draftTagId}
              onSelectTag={setDraftTagId}
            />
          </Suspense>
        )}
        <textarea
          rows={2}
          maxLength={2000}
          autoFocus
          aria-label="Kartennotiz bearbeiten"
          placeholder={
            cardType === 'red'
              ? 'Begründung / Vorfallsbeschreibung (erforderlich)...'
              : 'Notiz hinzufügen oder ändern...'
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              onCancelEdit();
            } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSave();
            }
          }}
          disabled={saving}
          className="w-full rounded-xl border border-amber-500/40 bg-surface-1/90 px-3 py-2 text-sm text-on-surface placeholder:text-on-surface-muted focus:border-amber-400"
        />
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            onClick={onCancelEdit}
            disabled={saving}
            className="inline-flex items-center gap-1 rounded-lg bg-surface-2 px-2.5 py-1 text-2xs font-bold text-on-surface-variant transition hover:bg-surface-3 disabled:opacity-50"
          >
            <X className="h-3 w-3" aria-hidden="true" />
            <span>Abbrechen</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-2xs font-bold text-on-accent transition hover:bg-amber-400 disabled:opacity-50"
          >
            <Check className="h-3 w-3" aria-hidden="true" />
            <span>{saving ? 'Speichere...' : 'Speichern'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
      {note ? (
        <p className="text-on-surface-variant text-sm italic break-words">&bdquo;{note}&ldquo;</p>
      ) : (
        <p className="text-on-surface-muted text-2xs italic">{emptyLabel}</p>
      )}
      {canEdit && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onStartEdit();
          }}
          className="inline-flex items-center gap-1 rounded-lg border border-hairline-strong/80 bg-surface-1/70 px-2 py-0.5 text-2xs font-semibold text-amber-300 transition hover:border-amber-500/40 hover:bg-surface-2 hover:text-amber-200"
          title={note ? 'Notiz bearbeiten' : 'Notiz nachträglich hinzufügen'}
        >
          {note ? (
            <>
              <Pencil className="h-3 w-3" aria-hidden="true" />
              <span>Notiz ändern</span>
            </>
          ) : (
            <>
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>Notiz hinzufügen</span>
            </>
          )}
        </button>
      )}
    </div>
  );
};
