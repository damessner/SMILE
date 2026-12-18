import type React from 'react';
import { useState } from 'react';
import { Send } from 'lucide-react';
import { FormField } from '../ui';

export type InlineNoteCardType = 'green' | 'yellow';

export interface QuickInlineNoteBarProps {
  pupilId: number;
  pupilName: string;
  saving: boolean;
  onSaveNote: (
    pupilId: number,
    noteText: string,
    cardType: InlineNoteCardType,
  ) => Promise<boolean>;
}

/**
 * Per-pupil quick observation note bar for the expanded Schulalltag class row.
 * Keeps draft text and green/yellow card toggle in local state so interactions
 * never re-render the parent roster.
 */
export const QuickInlineNoteBar: React.FC<QuickInlineNoteBarProps> = ({
  pupilId,
  pupilName,
  saving,
  onSaveNote,
}) => {
  const [draft, setDraft] = useState('');
  const [cardType, setCardType] = useState<InlineNoteCardType>('green');

  const handleSubmit = async () => {
    const trimmed = draft.trim();
    if (!trimmed || saving) return;
    const saved = await onSaveNote(pupilId, trimmed, cardType);
    if (saved) {
      setDraft('');
    }
  };

  return (
    <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5">
      <div
        role="group"
        aria-label={`Kartentyp für Kurznotiz von ${pupilName}`}
        className="inline-flex items-center rounded-xl border border-hairline-strong/80 bg-surface-0/80 p-0.5 shrink-0"
      >
        <button
          type="button"
          onClick={() => setCardType('green')}
          aria-pressed={cardType === 'green'}
          disabled={saving}
          className={`focus-ring h-8 px-2.5 rounded-lg text-2xs font-bold transition ${
            cardType === 'green'
              ? 'bg-emerald-500/20 text-positive border border-emerald-500/50'
              : 'text-on-surface-muted hover:text-on-surface border border-transparent'
          }`}
        >
          Grün
        </button>
        <button
          type="button"
          onClick={() => setCardType('yellow')}
          aria-pressed={cardType === 'yellow'}
          disabled={saving}
          className={`focus-ring h-8 px-2.5 rounded-lg text-2xs font-bold transition ${
            cardType === 'yellow'
              ? 'bg-amber-500/20 text-caution border border-amber-500/50'
              : 'text-on-surface-muted hover:text-on-surface border border-transparent'
          }`}
        >
          Gelb
        </button>
      </div>
      <FormField
        label={`Kurznotiz für ${pupilName} hinzufügen`}
        visuallyHiddenLabel
        className="flex-1 min-w-[160px]"
      >
        <input
          type="text"
          placeholder={
            cardType === 'green'
              ? 'Kurznotiz hinzufügen (als grüne Karte)...'
              : 'Kurznotiz hinzufügen (als gelbe Karte)...'
          }
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleSubmit();
          }}
          className={`field w-full h-9 px-3 rounded-xl placeholder:text-on-surface-variant/60 text-sm selectable ${
            cardType === 'yellow' ? 'focus:border-amber-400' : 'focus:border-accent'
          }`}
        />
      </FormField>
      <button
        type="button"
        onClick={() => void handleSubmit()}
        disabled={saving || !draft.trim()}
        aria-label="Kurznotiz speichern"
        className={`pressable focus-ring h-9 px-3 rounded-xl flex items-center justify-center gap-1.5 transition disabled:opacity-40 text-2xs font-bold shrink-0 ${
          cardType === 'yellow' ? 'smile-card-yellow' : 'smile-card-green'
        }`}
      >
        <Send className="w-4 h-4" aria-hidden="true" />
        <span>Speichern</span>
      </button>
    </div>
  );
};
