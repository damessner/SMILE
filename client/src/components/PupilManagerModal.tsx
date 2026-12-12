import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { UserPlus, Edit2, Archive, X, Check } from 'lucide-react';
import { addPupil, updatePupil, archivePupil } from '../services/api';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmDialog';
import { Dialog, FormField, IconButton } from './ui';
import { PupilWithData, SchoolClass } from '../types';

interface PupilManagerModalProps {
  currentClass: SchoolClass;
  classes: SchoolClass[];
  pupils: PupilWithData[];
  onPupilsChanged: () => void;
  onClose: () => void;
}

export const PupilManagerModal: React.FC<PupilManagerModalProps> = ({
  currentClass,
  classes,
  pupils,
  onPupilsChanged,
  onClose,
}) => {
  const [newFullName, setNewFullName] = useState('');
  const [editingPupil, setEditingPupil] = useState<{ id: number; fullName: string; classId: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const editNameInputRef = useRef<HTMLInputElement>(null);
  const editButtonRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const pendingFocusPupilIdRef = useRef<number | null>(null);
  const toast = useToast();
  const confirm = useConfirm();

  const cancelEdit = useCallback((pupilId: number) => {
    pendingFocusPupilIdRef.current = pupilId;
    setEditingPupil(null);
  }, []);

  const editingPupilId = editingPupil?.id ?? null;

  useLayoutEffect(() => {
    if (editingPupilId !== null) {
      editNameInputRef.current?.focus();
      return;
    }
    if (pendingFocusPupilIdRef.current !== null) {
      const pupilId = pendingFocusPupilIdRef.current;
      pendingFocusPupilIdRef.current = null;
      editButtonRefs.current.get(pupilId)?.focus();
    }
  }, [editingPupilId]);

  const handleAdd = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!newFullName.trim()) return;
    setLoading(true);
    try {
      await addPupil(currentClass.id, newFullName.trim());
      setNewFullName('');
      onPupilsChanged();
    } catch (e: any) {
      toast.error(e.message || 'Hinzufügen fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdate = async () => {
    if (!editingPupil) return;

    const original = pupils.find((pupil) => pupil.id === editingPupil.id);
    if (original && original.classId !== editingPupil.classId) {
      const target = classes.find((cls) => cls.id === editingPupil.classId);
      const ok = await confirm({
        title: 'Schüler*in verschieben?',
        message: `${editingPupil.fullName} wird von Klasse ${currentClass.name} nach Klasse ${target?.name ?? editingPupil.classId} verschoben. Die bisherigen Bewertungen bleiben in der alten Klasse erhalten.`,
        confirmLabel: 'Verschieben',
        tone: 'danger',
      });
      if (!ok) return;
    }

    setLoading(true);
    try {
      await updatePupil(editingPupil.id, editingPupil.fullName, editingPupil.classId);
      setEditingPupil(null);
      onPupilsChanged();
      toast.success('Schülerdaten gespeichert.');
    } catch (e: any) {
      toast.error(e.message || 'Bearbeiten fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  const handleArchive = async (id: number, name: string) => {
    const ok = await confirm({
      title: 'Schüler*in archivieren?',
      message: `${name} wird aus den aktiven Klassenlisten entfernt. Historische Bewertungen, Karten und Konferenzbeschlüsse bleiben erhalten.`,
      confirmLabel: 'Archivieren',
      tone: 'danger',
    });
    if (!ok) return;
    setLoading(true);
    try {
      await archivePupil(id);
      onPupilsChanged();
      toast.success(`${name} archiviert.`);
    } catch (e: any) {
      toast.error(e.message || 'Archivieren fehlgeschlagen');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      onClose={onClose}
      labelledBy="pupil-manager-modal-title"
      panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-lg p-6 shadow-lg flex flex-col max-h-[85vh]"
    >
        {/* Header */}
        <div className="flex items-center justify-between pb-4 border-b border-hairline mb-4">
          <div>
            <h3 id="pupil-manager-modal-title" className="text-xl font-bold text-on-surface">Schülerverwaltung</h3>
            <p className="text-sm text-on-surface-muted">Klasse {currentClass.name} · Schüler hinzufügen, bearbeiten oder archivieren</p>
          </div>
          <IconButton
            label="Schließen"
            onClick={onClose}
            className="text-on-surface-muted hover:text-on-surface"
          >
            <X className="w-5 h-5" />
          </IconButton>
        </div>

        {/* Add Pupil Form */}
        <form onSubmit={handleAdd} className="flex gap-2 mb-6">
          <FormField
            label="Neuer Schülername"
            visuallyHiddenLabel
            className="flex-1"
          >
            <input
              type="text"
              required
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="Neuer Schülername (z.B. Mustermann Max)"
              className="w-full px-4 py-2.5 rounded-xl bg-surface-2 border border-hairline-strong text-on-surface placeholder:text-on-surface-muted text-sm focus:border-amber-400"
            />
          </FormField>
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-on-accent font-bold text-sm flex items-center gap-1.5 transition shadow"
          >
            <UserPlus className="w-4 h-4" />
            <span>Hinzufügen</span>
          </button>
        </form>

        {/* Pupil List */}
        <div className="flex-1 overflow-y-auto space-y-2 pr-1">
          {pupils.map((p) => {
            const isEditing = editingPupil?.id === p.id;

            return (
              <div
                key={p.id}
                className="flex items-center justify-between p-3 rounded-2xl bg-surface-2/60 border border-hairline-strong/60 text-sm"
              >
                {isEditing ? (
                  <div
                    className="flex items-center gap-2 flex-1 mr-2"
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        cancelEdit(p.id);
                      }
                    }}
                  >
                    <FormField
                      label="Schülername"
                      visuallyHiddenLabel
                      className="flex-1"
                    >
                      <input
                        ref={editNameInputRef}
                        type="text"
                        value={editingPupil.fullName}
                        onChange={(e) => setEditingPupil({ ...editingPupil, fullName: e.target.value })}
                        className="w-full px-3 py-1.5 rounded-lg bg-surface-1 border border-hairline-strong text-on-surface text-sm"
                      />
                    </FormField>
                    <FormField label="Klasse" visuallyHiddenLabel>
                      <select
                        value={editingPupil.classId}
                        onChange={(e) => setEditingPupil({ ...editingPupil, classId: parseInt(e.target.value, 10) })}
                        className="px-2 py-1.5 rounded-lg bg-surface-1 border border-hairline-strong text-on-surface text-sm"
                      >
                        {classes.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </FormField>
                    <IconButton
                      label="Speichern"
                      variant="success"
                      size="sm"
                      onClick={handleUpdate}
                      className="bg-emerald-500 text-on-accent hover:bg-emerald-400"
                    >
                      <Check className="w-4 h-4" />
                    </IconButton>
                    <IconButton
                      label="Abbrechen"
                      variant="secondary"
                      size="sm"
                      onClick={() => cancelEdit(p.id)}
                      className="bg-surface-3 text-on-surface-variant hover:bg-surface-highest border-transparent"
                    >
                      <X className="w-4 h-4" />
                    </IconButton>
                  </div>
                ) : (
                  <>
                    <span className="font-semibold text-on-surface">{p.fullName}</span>
                    <div className="flex items-center gap-2">
                      <IconButton
                        ref={(el) => {
                          if (el) {
                            editButtonRefs.current.set(p.id, el);
                          } else {
                            editButtonRefs.current.delete(p.id);
                          }
                        }}
                        label="Bearbeiten / Klasse wechseln"
                        tooltip
                        size="sm"
                        onClick={() => setEditingPupil({ id: p.id, fullName: p.fullName, classId: p.classId })}
                        className="text-on-surface-muted hover:text-on-surface hover:bg-surface-3"
                      >
                        <Edit2 className="w-4 h-4" />
                      </IconButton>
                      <IconButton
                        label="Archivieren"
                        tooltip
                        size="sm"
                        onClick={() => handleArchive(p.id, p.fullName)}
                        className="text-on-surface-muted hover:text-red-400 hover:bg-surface-3"
                      >
                        <Archive className="w-4 h-4" />
                      </IconButton>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
    </Dialog>
  );
};
