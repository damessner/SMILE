import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, Check, Pencil, Plus, RotateCcw, Tag, X } from 'lucide-react';
import type { BehaviorTag, BehaviorTagTargetType } from '../types';
import {
  archiveBehaviorTag,
  createBehaviorTag,
  getBehaviorTags,
  reorderBehaviorTags,
  updateBehaviorTag,
} from '../services/api';
import { Button, Dialog, LiveRegion, SegmentedTabs, TabPanel } from './ui';
import { useToast } from './Toast';
import { BEHAVIOR_TAG_UPDATED_EVENT } from '../hooks/useBehaviorTags';

const TARGET_TABS: Array<{ type: BehaviorTagTargetType; label: string; dotClass: string }> = [
  { type: 'green', label: 'Grün', dotClass: 'bg-emerald-400' },
  { type: 'yellow', label: 'Gelb', dotClass: 'bg-amber-400' },
  { type: 'red', label: 'Rot', dotClass: 'bg-rose-400' },
  { type: 'timeout', label: 'Time-Out', dotClass: 'bg-orange-400' },
  { type: 'cooldown', label: 'Cool-Down', dotClass: 'bg-sky-400' },
  { type: 'stage_action', label: 'Stufenmaßnahme', dotClass: 'bg-surface-3' },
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
  const renameButtonRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const pendingFocusTagIdRef = useRef<string | null>(null);

  const cancelRename = useCallback((tagId: string) => {
    pendingFocusTagIdRef.current = tagId;
    setEditingId(null);
  }, []);

  useLayoutEffect(() => {
    if (editingId !== null || pendingFocusTagIdRef.current === null) return;
    const tagId = pendingFocusTagIdRef.current;
    pendingFocusTagIdRef.current = null;
    renameButtonRefs.current.get(tagId)?.focus();
  }, [editingId]);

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

  const handleCreate = async (e: React.SubmitEvent<HTMLFormElement>) => {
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
      panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-2xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl"
    >
      {/* Header */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-6 py-4 border-b border-hairline">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 text-caution flex items-center justify-center">
            <Tag className="w-4 h-4" aria-hidden="true" />
          </div>
          <div>
            <h2 id="behavior-tag-manager-title" className="text-base font-bold text-on-surface">
              Schulweite Verhaltenstags verwalten
            </h2>
            <p className="text-2xs text-on-surface-muted">
              Vorlagen für Karten, Time-Outs, Cool-Downs und Stufenmaßnahmen festlegen.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Schließen"
          className="focus-ring p-2 rounded-xl bg-surface-2 text-on-surface-muted hover:text-on-surface transition"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Category Tabs */}
      <div className="shrink-0 px-6 py-3 border-b border-hairline bg-surface-0/40">
        <SegmentedTabs<BehaviorTagTargetType>
          mode="tabs"
          variant="custom"
          idPrefix="behavior-tag-manager"
          aria-label="Tag-Kategorien"
          value={activeType}
          onChange={(nextType) => {
            setActiveType(nextType);
            setEditingId(null);
          }}
          className="flex flex-wrap items-center gap-1.5"
          itemClassName="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-bold transition"
          activeItemClassName="bg-surface-2 text-on-surface border border-hairline-strong shadow-sm"
          inactiveItemClassName="text-on-surface-muted hover:text-on-surface hover:bg-surface-2/50 border border-transparent"
          items={TARGET_TABS.map((tab) => {
            const count = tags.filter((t) => t.targetType === tab.type && t.isActive).length;
            return {
              value: tab.type,
              label: tab.label,
              icon: <span className={`w-2 h-2 rounded-full ${tab.dotClass}`} aria-hidden="true" />,
              badge: (
                <span className="px-1.5 py-0.5 rounded-full bg-surface-1 text-2xs text-on-surface-muted tabular">
                  {count}
                </span>
              ),
            };
          })}
        />
      </div>

      {/* Body */}
      <TabPanel
        idPrefix="behavior-tag-manager"
        value={activeType}
        className="flex-1 overflow-y-auto px-6 py-4 space-y-5"
      >
        {/* Create new tag form */}
        <form onSubmit={handleCreate} className="flex items-center gap-2">
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            maxLength={80}
            placeholder="Neuen Tag anlegen (z.B. Konstruktive Gruppenarbeit)..."
            aria-label="Neuen Verhaltenstag anlegen"
            className="field focus-ring flex-1 rounded-xl bg-surface-0 px-3.5 py-2 text-sm focus:border-amber-400"
          />
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={creating || !newLabel.trim()}
            className="rounded-xl px-4 py-2 gap-1.5"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Hinzufügen</span>
          </Button>
        </form>

        {/* Active tags list */}
        <div className="space-y-2">
          <h3 className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
            Aktive Tags ({activeTagsForType.length})
          </h3>

          <LiveRegion>
            {loading ? (
              <p className="text-sm text-on-surface-muted py-4 text-center">
                Lade Verhaltenstags...
              </p>
            ) : activeTagsForType.length === 0 ? (
              <p className="text-sm text-on-surface-muted italic py-4 text-center rounded-2xl border border-hairline bg-surface-0/40">
                Keine aktiven Tags in dieser Kategorie.
              </p>
            ) : null}
          </LiveRegion>
          {!loading && activeTagsForType.length > 0 && (
            <ul className="space-y-2">
              {activeTagsForType.map((tag, index) => {
                const isEditing = editingId === tag.id;
                const isBusy = savingId === tag.id || reordering;
                return (
                  <li
                    key={tag.id}
                    className="flex items-center justify-between gap-2 rounded-2xl border border-hairline bg-surface-0/60 px-3.5 py-2.5"
                  >
                    {isEditing ? (
                      // biome-ignore lint/a11y/noStaticElementInteractions: Captures Escape key bubbling from the inline rename input and action buttons.
                      <div
                        className="flex-1 flex items-center gap-2"
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.preventDefault();
                            e.stopPropagation();
                            cancelRename(tag.id);
                          }
                        }}
                      >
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
                              e.preventDefault();
                              e.stopPropagation();
                              cancelRename(tag.id);
                            }
                          }}
                          className="field focus-ring flex-1 rounded-lg bg-surface-1 px-2.5 py-1 text-sm"
                        />
                        <button
                          type="button"
                          onClick={() => void handleSaveRename(tag)}
                          disabled={isBusy}
                          aria-label="Speichern"
                          className="focus-ring p-1.5 rounded-lg bg-emerald-500/20 text-positive hover:bg-emerald-500/30 transition"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => cancelRename(tag.id)}
                          aria-label="Abbrechen"
                          className="focus-ring p-1.5 rounded-lg bg-surface-2 text-on-surface-muted hover:text-on-surface transition"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="text-sm font-semibold text-on-surface truncate">
                          {tag.label}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleMove(index, -1)}
                            disabled={index === 0 || isBusy}
                            aria-label={`${tag.label} nach oben verschieben`}
                            title="Nach oben"
                            className="focus-ring p-1.5 rounded-lg bg-surface-2/80 text-on-surface-muted hover:text-on-surface disabled:opacity-30 transition"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleMove(index, 1)}
                            disabled={index === activeTagsForType.length - 1 || isBusy}
                            aria-label={`${tag.label} nach unten verschieben`}
                            title="Nach unten"
                            className="focus-ring p-1.5 rounded-lg bg-surface-2/80 text-on-surface-muted hover:text-on-surface disabled:opacity-30 transition"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            ref={(el) => {
                              if (el) {
                                renameButtonRefs.current.set(tag.id, el);
                              } else {
                                renameButtonRefs.current.delete(tag.id);
                              }
                            }}
                            type="button"
                            onClick={() => {
                              setEditingId(tag.id);
                              setEditingLabel(tag.label);
                            }}
                            disabled={isBusy}
                            aria-label={`${tag.label} umbenennen`}
                            title="Umbenennen"
                            className="focus-ring p-1.5 rounded-lg bg-surface-2/80 text-on-surface-variant hover:text-caution transition"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleArchive(tag)}
                            disabled={isBusy}
                            aria-label={`${tag.label} archivieren`}
                            title="Archivieren (bestehende Einträge bleiben erhalten)"
                            className="focus-ring p-1.5 rounded-lg bg-surface-2/80 text-on-surface-muted hover:text-critical transition"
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
          <div className="space-y-2 pt-3 border-t border-hairline">
            <h3 className="text-2xs font-bold uppercase tracking-wider text-on-surface-muted">
              Archivierte Tags ({archivedTagsForType.length})
            </h3>
            <p className="text-2xs text-on-surface-muted">
              Archivierte Tags bleiben an historischen Einträgen sichtbar, können aber nicht neu
              ausgewählt werden.
            </p>
            <ul className="space-y-1.5">
              {archivedTagsForType.map((tag) => (
                <li
                  key={tag.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-hairline/70 bg-surface-0/30 px-3 py-2"
                >
                  <span className="text-sm text-on-surface-muted line-through truncate">
                    {tag.label}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleReactivate(tag)}
                    disabled={savingId === tag.id}
                    className="focus-ring inline-flex items-center gap-1 rounded-lg bg-surface-2 hover:bg-surface-3 px-2.5 py-1 text-2xs font-bold text-on-surface transition disabled:opacity-40"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>Aktivieren</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </TabPanel>

      {/* Footer */}
      <div className="shrink-0 flex items-center justify-end px-6 py-3 border-t border-hairline bg-surface-0/40">
        <button
          type="button"
          onClick={onClose}
          className="focus-ring px-4 py-2 rounded-xl bg-surface-2 hover:bg-surface-3 text-on-surface text-sm font-bold transition"
        >
          Fertig
        </button>
      </div>
    </Dialog>
  );
};
