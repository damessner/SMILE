import type React from 'react';
import { useState } from 'react';
import { Send } from 'lucide-react';
import { FormField } from '../ui';

export interface QuickInlineNoteBarProps {
  pupilId: number;
  pupilName: string;
  saving: boolean;
  onSaveNote: (pupilId: number, noteText: string) => Promise<boolean>;
}

/**
 * Per-pupil quick observation note bar for the expanded Schulalltag class row.
 * Keeps draft text in local state so keystrokes never re-render the parent roster.
 */
export const QuickInlineNoteBar: React.FC<QuickInlineNoteBarProps> = ({
  pupilId,
  pupilName,
  saving,
  onSaveNote,
}) => {
  const [draft, setDraft] = useState('');

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || saving) return;
    const saved = await onSaveNote(pupilId, trimmed);
    if (saved) {
      setDraft('');
    }
  };

  return (
    <div className="flex items-center gap-1.5">
      <FormField
        label={`Kurznotiz für ${pupilName} hinzufügen`}
        visuallyHiddenLabel
        className="flex-1 min-w-0"
      >
        <input
          type="text"
          placeholder="Kurznotiz hinzufügen (als grüne Karte)..."
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSubmit();
          }}
          className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-hairline/60 text-on-surface placeholder:text-on-surface-variant/60 text-sm focus:border-accent selectable"
        />
      </FormField>
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={saving || !draft.trim()}
        aria-label="Kurznotiz speichern"
        className="pressable focus-ring h-9 px-3 rounded-xl smile-card-green flex items-center justify-center gap-1.5 transition disabled:opacity-40 text-2xs font-bold"
      >
        <Send className="w-4 h-4" aria-hidden="true" />
        <span>Speichern</span>
      </button>
    </div>
  );
};
