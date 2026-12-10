import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Check,
  Pencil,
  Plus,
  RotateCcw,
  Tag,
  X,
} from 'lucide-react';
import type { BehaviorTag, BehaviorTagTargetType } from '../types';
import {
  archiveBehaviorTag,
  createBehaviorTag,
  getBehaviorTags,
  reorderBehaviorTags,
  updateBehaviorTag,
} from '../services/api';
import { Dialog } from './ui/Dialog';
import { useToast } from './Toast';
import { BEHAVIOR_TAG_UPDATED_EVENT } from '../hooks/useBehaviorTags';

const TARGET_TABS: Array<{ type: BehaviorTagTargetType; label: string; dotClass: string }> = [
  { type: 'green', label: 'Grün', dotClass: 'bg-emerald-400' },
  { type: 'yellow', label: 'Gelb', dotClass: 'bg-amber-400' },
  { type: 'red', label: 'Rot', dotClass: 'bg-rose-400' },
  { type: 'timeout', label: 'Time-Out', dotClass: 'bg-orange-400' },
  { type: 'cooldown', label: 'Cool-Down', dotClass: 'bg-sky-400' },
  { type: 'stage_action', label: 'Stufenmaßnahme', dotClass: 'bg-slate-300' },
];

export interface BehaviorTagManagerModalProps {
  onClose: () => void;
  initialTargetType?: BehaviorTagTargetType;
  onTagsChanged?: () => void;
}

/**
 * Admin & head-teacher dialog for managing the school-wide behavior tag catalog:
 * create, rename, reorder (up/down), soft-archive, and reactivate archived tags.
 */
export const BehaviorTagManagerModal: React.FC<BehaviorTagManagerModalProps> = ({
  onClose,
  initialTargetType = 'green',
  onTagsChanged,
}) => {
  const toast = useToast();
  const [tags, setTags] = useState<BehaviorTag[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeType, setActiveType] = useState<BehaviorTagTargetType>(initialTargetType);

  const [newLabel, setNewLabel] = useState('');
  const [creating, setCreating] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  const notifyChanged = useCallback(() => {
    window.dispatchEvent(new Event(BEHAVIOR_TAG_UPDATED_EVENT));
    onTagsChanged?.();
  }, [onTagsChanged]);

  const loadTags = useCallback(async () => {
    try {
      setLoading(true);
      const res = await getBehaviorTags({ includeInactive: true });
      setTags(res.tags ?? []);
    } catch (e: any) {
      toast.error(e.message || 'Verhaltenstags konnten nicht geladen werden.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadTags();
  }, [loadTags]);

  const activeTagsForType = useMemo(
    () =>
      tags
        .filter((t) => t.targetType === activeType && t.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de')),
    [tags, activeType],
  );

  const archivedTagsForType = useMemo(
    () =>
      tags
        .filter((t) => t.targetType === activeType && !t.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'de')),
    [tags, activeType],
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabel.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      await createBehaviorTag({ targetType: activeType, label: trimmed });
      setNewLabel('');
      await loadTags();
      notifyChanged();
      toast.success(`Tag „${trimmed}“ angelegt.`);
    } catch (err: any) {
      toast.error(err.message || 'Tag konnte nicht angelegt werden.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveRename = async (tag: BehaviorTag) => {
    const trimmed = editingLabel.trim();
    if (!trimmed) {
      toast.error('Bitte geben Sie eine Bezeichnung ein.');
      return;
    }
    if (trimmed === tag.label) {
      setEditingId(null);
      return;
    }
    setSavingId(tag.id);
    try {
      await updateBehaviorTag(tag.id, { label: trimmed });
      setEditingId(null);
      await loadTags();
      notifyChanged();
      toast.success('Tag umbenannt.');
    } catch (err: any) {
      toast.error(err.message || 'Tag konnte nicht umbenannt werden.');
    } finally {
      setSavingId(null);
    }
  };

  const handleArchive = async (tag: BehaviorTag) => {
    setSavingId(tag.id);
    try {
      await archiveBehaviorTag(tag.id);
      await loadTags();
      notifyChanged();
      toast.success(`Tag „${tag.label}“ archiviert.`);
    } catch (err: any) {
      toast.error(err.message || 'Tag konnte nicht archiviert werden.');
    } finally {
      setSavingId(null);
    }
  };

  const handleReactivate = async (tag: BehaviorTag) => {
    setSavingId(tag.id);
    try {
      await updateBehaviorTag(tag.id, { isActive: true });
      await loadTags();
      notifyChanged();
      toast.success(`Tag „${tag.label}“ wieder aktiviert.`);
    } catch (err: any) {
      toast.error(err.message || 'Tag konnte nicht aktiviert werden.');
    } finally {
      setSavingId(null);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= activeTagsForType.length) return;
    const nextOrder = [...activeTagsForType];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(swapIndex, 0, moved);

    setReordering(true);
    try {
      await reorderBehaviorTags(
        activeType,
        nextOrder.map((t) => t.id),
      );
      await loadTags();
      notifyChanged();
    } catch (err: any) {
      toast.error(err.message || 'Reihenfolge konnte nicht gespeichert werden.');
    } finally {
      setReordering(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="behavior-tag-manager-title"
      panelClassName="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl"
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 flex items-center justify-center">
            <Tag className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id="behavior-tag-manager-title" className="text-base font-bold text-slate-50">
              Schulweite Verhaltenstags verwalten
            </h2>
            <p className="text-2xs text-slate-400">
              Vorlagen für Karten, Time-Outs, Cool-Downs und Stufenmaßnahmen festlegen.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Schließen"
          className="focus-ring p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-slate-50 transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Category Tabs */}
      <div className="shrink-0 px-6 py-3 border-b border-slate-800 bg-slate-950/40">
        <div role="tablist" aria-label="Tag-Kategorien" className="flex flex-wrap items-center gap-1.5">
          {TARGET_TABS.map((tab) => {
            const count = tags.filter((t) => t.targetType === tab.type && t.isActive).length;
            const selected = activeType === tab.type;
            return (
              <button
                key={tab.type}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => {
                  setActiveType(tab.type);
                  setEditingId(null);
                }}
                className={`focus-ring inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition ${
                  selected
                    ? 'bg-slate-800 text-slate-50 border border-slate-600 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50 border border-transparent'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${tab.dotClass}`} aria-hidden="true" />
                <span>{tab.label}</span>
                <span className="px-1.5 py-0.5 rounded-full bg-slate-900 text-2xs text-slate-400 tabular">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
        {/* Create new tag form */}
        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            maxLength={80}
            placeholder="Neuen Tag anlegen (z.B. Konstruktive Gruppenarbeit)..."
            aria-label="Neuen Verhaltenstag anlegen"
            className="focus-ring flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-amber-400"
          />
          <button
            type="submit"
            disabled={creating || !newLabel.trim()}
            className="pressable focus-ring inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 text-sm font-bold text-slate-950 transition disabled:opacity-40"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Hinzufügen</span>
          </button>
        </form>

        {/* Active tags list */}
        <div className="space-y-2">
          <h3 className="text-2xs font-bold uppercase tracking-wider text-slate-400">
            Aktive Tags ({activeTagsForType.length})
          </h3>

          {loading ? (
            <p className="text-sm text-slate-400 py-4 text-center">Lade Verhaltenstags...</p>
          ) : activeTagsForType.length === 0 ? (
            <p className="text-sm text-slate-500 italic py-4 text-center rounded-2xl border border-slate-800 bg-slate-950/40">
              Keine aktiven Tags in dieser Kategorie.
            </p>
          ) : (
            <ul className="space-y-2">
              {activeTagsForType.map((tag, index) => {
                const isEditing = editingId === tag.id;
                const isBusy = savingId === tag.id || reordering;
                return (
                  <li
                    key={tag.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5"
                  >
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-2">
                        <input
                          type="text"
                          value={editingLabel}
                          onChange={(e) => setEditingLabel(e.target.value)}
                          maxLength={80}
                          autoFocus
                          aria-label="Tag-Bezeichnung bearbeiten"
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              void handleSaveRename(tag);
                            } else if (e.key === 'Escape') {
                              setEditingId(null);
                            }
                          }}
                          className="focus-ring flex-1 rounded-lg border border-amber-500/40 bg-slate-900 px-2.5 py-1 text-sm text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveRename(tag)}
                          disabled={isBusy}
                          aria-label="Speichern"
                          className="focus-ring p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 transition"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Abbrechen"
                          className="focus-ring p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-slate-100 transition"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="text-sm font-semibold text-slate-100 truncate">
                          {tag.label}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleMove(index, -1)}
                            disabled={index === 0 || isBusy}
                            aria-label={`${tag.label} nach oben verschieben`}
                            title="Nach oben"
                            className="focus-ring p-1.5 rounded-lg bg-slate-800/80 text-slate-400 hover:text-slate-100 disabled:opacity-30 transition"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMove(index, 1)}
                            disabled={index === activeTagsForType.length - 1 || isBusy}
                            aria-label={`${tag.label} nach unten verschieben`}
                            title="Nach unten"
                            className="focus-ring p-1.5 rounded-lg bg-slate-800/80 text-slate-400 hover:text-slate-100 disabled:opacity-30 transition"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(tag.id);
                              setEditingLabel(tag.label);
                            }}
                            disabled={isBusy}
                            aria-label={`${tag.label} umbenennen`}
                            title="Umbenennen"
                            className="focus-ring p-1.5 rounded-lg bg-slate-800/80 text-slate-300 hover:text-amber-300 transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleArchive(tag)}
                            disabled={isBusy}
                            aria-label={`${tag.label} archivieren`}
                            title="Archivieren (bestehende Einträge bleiben erhalten)"
                            className="focus-ring p-1.5 rounded-lg bg-slate-800/80 text-slate-400 hover:text-rose-300 transition"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Archived tags list */}
        {archivedTagsForType.length > 0 && (
          <div className="space-y-2 pt-3 border-t border-slate-800">
            <h3 className="text-2xs font-bold uppercase tracking-wider text-slate-500">
              Archivierte Tags ({archivedTagsForType.length})
            </h3>
            <p className="text-2xs text-slate-500">
              Archivierte Tags bleiben an historischen Einträgen sichtbar, können aber nicht neu ausgewählt werden.
            </p>
            <ul className="space-y-1.5">
              {archivedTagsForType.map((tag) => (
                <li
                  key={tag.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-slate-800/70 bg-slate-950/30 px-3 py-2"
                >
                  <span className="text-sm text-slate-400 line-through truncate">{tag.label}</span>
                  <button
                    type="button"
                    onClick={() => void handleReactivate(tag)}
                    disabled={savingId === tag.id}
                    className="focus-ring inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-2xs font-bold text-slate-200 transition disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Aktivieren</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="shrink-0 flex items-center justify-end px-6 py-3 border-t border-slate-800 bg-slate-950/40">
        <button
          type="button"
          onClick={onClose}
          className="focus-ring px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-bold transition"
        >
          Fertig
        </button>
      </div>
    </Dialog>
  );
};
