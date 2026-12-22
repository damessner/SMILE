import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { UserPlus, Edit2, Archive, X, Check, Upload } from 'lucide-react';
import { addPupil, bulkAddPupils, updatePupil, archivePupil } from '../services/api';
import {
  buildBulkPreviewItems,
  MAX_BULK_IMPORT_NAMES,
  parsePastedPupilNames,
  parsePupilImportFile,
} from '../lib/pupilBulkImport';
import { useToast } from './Toast';
import { useConfirm } from './ConfirmDialog';
import {
  Button,
  Checkbox,
  Chip,
  Dialog,
  FormField,
  IconButton,
  SegmentedTabs,
  StatusBanner,
  TabPanel,
} from './ui';
import { PupilWithData, SchoolClass } from '../types';

type PupilManagerTab = 'single' | 'bulk';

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
  const [activeTab, setActiveTab] = useState<PupilManagerTab>('single');
  const [newFullName, setNewFullName] = useState('');
  const [editingPupil, setEditingPupil] = useState<{ id: number; fullName: string; classId: number } | null>(null);
  const [loading, setLoading] = useState(false);

  // Bulk import state
  const [bulkText, setBulkText] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [bulkError, setBulkError] = useState<string | null>(null);
  const [parsingFile, setParsingFile] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const editNameInputRef = useRef<HTMLInputElement>(null);
  const editButtonRefs = useRef<Map<number, HTMLButtonElement | null>>(new Map());
  const pendingFocusPupilIdRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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

  const parsedBulkNames = useMemo(() => parsePastedPupilNames(bulkText), [bulkText]);
  const previewItems = useMemo(
    () => buildBulkPreviewItems(parsedBulkNames, pupils),
    [parsedBulkNames, pupils],
  );
  const duplicateCount = useMemo(
    () => previewItems.filter((item) => item.duplicateReason !== null).length,
    [previewItems],
  );
  const newCount = previewItems.length - duplicateCount;
  const namesToSubmit = useMemo(
    () =>
      previewItems
        .filter((item) => !skipDuplicates || item.duplicateReason === null)
        .map((item) => item.name),
    [previewItems, skipDuplicates],
  );
  const hasTooLongName = useMemo(
    () => previewItems.some((item) => item.tooLong && (!skipDuplicates || item.duplicateReason === null)),
    [previewItems, skipDuplicates],
  );
  const exceedsMaxBatch = namesToSubmit.length > MAX_BULK_IMPORT_NAMES;
  const importCount = namesToSubmit.length;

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

  const handleFileImport = async (file: File) => {
    setParsingFile(true);
    setBulkError(null);
    try {
      const extracted = await parsePupilImportFile(file);
      if (extracted.length === 0) {
        setBulkError('In der Datei wurden keine Schülernamen gefunden.');
        return;
      }
      setBulkText(extracted.join('\n'));
    } catch (err: any) {
      setBulkError(err?.message || 'Die Datei konnte nicht gelesen werden.');
    } finally {
      setParsingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFileImport(file);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFile(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFileImport(file);
    }
  };

  const handleRemovePreviewItem = (removeIndex: number) => {
    const remaining = previewItems
      .filter((item) => item.index !== removeIndex)
      .map((item) => item.name);
    setBulkText(remaining.join('\n'));
    setBulkError(null);
  };

  const handleBulkImport = async () => {
    if (importCount === 0 || hasTooLongName || exceedsMaxBatch) return;
    setLoading(true);
    setBulkError(null);
    try {
      const result = await bulkAddPupils(currentClass.id, namesToSubmit, skipDuplicates);
      setBulkText('');
      onPupilsChanged();
      const totalSkipped = result.skippedCount + (skipDuplicates ? duplicateCount : 0);
      if (result.createdCount > 0 && totalSkipped > 0) {
        toast.success(
          `${result.createdCount} Schüler importiert, ${totalSkipped} ${totalSkipped === 1 ? 'Duplikat' : 'Duplikate'} übersprungen.`,
        );
      } else if (result.createdCount > 0) {
        toast.success(`${result.createdCount} Schüler importiert.`);
      } else {
        toast.info('Alle Namen wurden als Duplikate übersprungen.');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Massenimport fehlgeschlagen');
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

  const validationError =
    bulkError ??
    (exceedsMaxBatch
      ? `Maximal ${MAX_BULK_IMPORT_NAMES} Schüler können gleichzeitig importiert werden (aktuell ${importCount}).`
      : hasTooLongName
        ? 'Ein oder mehrere Namen sind länger als 200 Zeichen.'
        : null);

  return (
    <Dialog
      onClose={onClose}
      labelledBy="pupil-manager-modal-title"
      panelClassName="bg-surface-1 border border-hairline rounded-3xl w-full max-w-lg p-6 shadow-lg flex flex-col max-h-[85vh]"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-4 border-b border-hairline mb-4 shrink-0">
        <div>
          <h2 id="pupil-manager-modal-title" className="text-xl font-bold text-on-surface">
            Schülerverwaltung
          </h2>
          <p className="text-sm text-on-surface-muted">
            Klasse {currentClass.name} · Schüler hinzufügen, bearbeiten oder archivieren
          </p>
        </div>
        <IconButton
          label="Schließen"
          onClick={onClose}
          className="text-on-surface-muted hover:text-on-surface"
        >
          <X className="w-5 h-5" />
        </IconButton>
      </div>

      {/* Mode Tabs */}
      <SegmentedTabs<PupilManagerTab>
        mode="tabs"
        idPrefix="pupil-manager"
        aria-label="Eingabemodus"
        value={activeTab}
        onChange={(nextTab) => {
          setActiveTab(nextTab);
          if (nextTab === 'bulk') {
            setEditingPupil(null);
          }
        }}
        className="grid grid-cols-2 w-full mb-4 shrink-0"
        itemClassName="justify-center"
        items={[
          { value: 'single', label: 'Einzeln' },
          { value: 'bulk', label: 'Massenimport' },
        ]}
      />

      {activeTab === 'single' ? (
        <TabPanel
          idPrefix="pupil-manager"
          value="single"
          className="flex-1 flex flex-col min-h-0"
        >
          {/* Add Pupil Form */}
          <form onSubmit={handleAdd} className="flex gap-2 mb-6 shrink-0">
            <FormField label="Neuer Schülername" visuallyHiddenLabel className="flex-1">
              <input
                type="text"
                required
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                placeholder="Neuer Schülername (z.B. Mustermann Max)"
                className="field w-full px-4 py-2.5 rounded-xl text-sm focus:border-amber-400"
              />
            </FormField>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={loading}
              className="rounded-xl px-4 py-2.5 gap-1.5"
            >
              <UserPlus className="w-4 h-4" />
              <span>Hinzufügen</span>
            </Button>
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
                      <FormField label="Schülername" visuallyHiddenLabel className="flex-1">
                        <input
                          ref={editNameInputRef}
                          type="text"
                          value={editingPupil.fullName}
                          onChange={(e) =>
                            setEditingPupil({ ...editingPupil, fullName: e.target.value })
                          }
                          className="field w-full px-3 py-1.5 rounded-lg bg-surface-1 text-sm"
                        />
                      </FormField>
                      <FormField label="Klasse" visuallyHiddenLabel>
                        <select
                          value={editingPupil.classId}
                          onChange={(e) =>
                            setEditingPupil({
                              ...editingPupil,
                              classId: parseInt(e.target.value, 10),
                            })
                          }
                          className="field px-2 py-1.5 rounded-lg bg-surface-1 text-sm"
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
                          onClick={() =>
                            setEditingPupil({ id: p.id, fullName: p.fullName, classId: p.classId })
                          }
                          className="text-on-surface-muted hover:text-on-surface hover:bg-surface-3"
                        >
                          <Edit2 className="w-4 h-4" />
                        </IconButton>
                        <IconButton
                          label="Archivieren"
                          tooltip
                          size="sm"
                          onClick={() => handleArchive(p.id, p.fullName)}
                          className="text-on-surface-muted hover:text-critical hover:bg-surface-3"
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
        </TabPanel>
      ) : (
        <TabPanel idPrefix="pupil-manager" value="bulk" className="flex-1 flex flex-col min-h-0">
          <div className="flex-1 overflow-y-auto space-y-4 pr-1">
            {/* File Upload Dropzone */}
            <section
              aria-label="Datei-Upload"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingFile(true);
              }}
              onDragLeave={() => setIsDraggingFile(false)}
              onDrop={handleDrop}
              className={`px-4 py-3.5 rounded-2xl border border-dashed flex items-center justify-between gap-3 transition-colors ${
                isDraggingFile
                  ? 'border-amber-400 bg-surface-2'
                  : 'border-hairline-strong bg-surface-0/60 hover:border-on-surface-muted'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-surface-2 border border-hairline flex items-center justify-center text-on-surface-muted shrink-0">
                  <Upload className="w-4 h-4" aria-hidden="true" />
                </div>
                <p className="text-xs text-on-surface-variant leading-snug">
                  CSV- oder Excel-Datei (.csv, .xlsx) hier ablegen oder auswählen
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={parsingFile || loading}
                onClick={() => fileInputRef.current?.click()}
                className="rounded-xl whitespace-nowrap shrink-0"
              >
                {parsingFile ? 'Wird gelesen…' : 'Datei wählen'}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleFileInputChange}
                className="sr-only"
                aria-label="CSV- oder Excel-Datei auswählen"
              />
            </section>

            {validationError && (
              <StatusBanner tone="error" density="inline">
                {validationError}
              </StatusBanner>
            )}

            {/* Multi-line Paste Textarea */}
            <FormField label="Oder Namen einfügen (ein Name pro Zeile)">
              <textarea
                rows={5}
                value={bulkText}
                onChange={(e) => {
                  setBulkText(e.target.value);
                  setBulkError(null);
                }}
                placeholder={'Lukas Gruber\nAnna Hofer\nTobias Moser'}
                className="field w-full rounded-2xl px-4 py-3 text-sm leading-relaxed resize-none"
              />
            </FormField>

            {/* Preview List */}
            {previewItems.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-on-surface-variant">
                    Vorschau{' '}
                    <span className="text-on-surface-muted font-normal">
                      ({newCount} neu
                      {duplicateCount > 0
                        ? ` · ${duplicateCount} ${duplicateCount === 1 ? 'Duplikat' : 'Duplikate'}`
                        : ''}
                      )
                    </span>
                  </h3>
                </div>
                <ul aria-label="Vorschau der zu importierenden Schüler" className="space-y-1.5">
                  {previewItems.map((item) => (
                    <li
                      key={`${item.index}-${item.name}`}
                      className={`px-3.5 py-2 rounded-xl border flex items-center justify-between gap-2 ${
                        item.tooLong
                          ? 'bg-surface-0/70 border-critical/40'
                          : item.duplicateReason !== null
                            ? 'bg-surface-0/70 border-amber-500/30'
                            : 'bg-surface-0 border-hairline'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-xs font-medium truncate ${
                            item.duplicateReason !== null
                              ? 'text-on-surface-muted'
                              : 'text-on-surface'
                          }`}
                        >
                          {item.name}
                        </span>
                        {item.duplicateReason === 'existing' && (
                          <Chip tone="amber" className="shrink-0">
                            Bereits in Klasse {currentClass.name}
                          </Chip>
                        )}
                        {item.duplicateReason === 'batch' && (
                          <Chip tone="amber" className="shrink-0">
                            Doppelt in Liste
                          </Chip>
                        )}
                        {item.tooLong && (
                          <Chip tone="rose" className="shrink-0">
                            Max. 200 Zeichen
                          </Chip>
                        )}
                      </div>
                      <IconButton
                        label={`${item.name} entfernen`}
                        size="sm"
                        onClick={() => handleRemovePreviewItem(item.index)}
                        className="text-on-surface-muted hover:text-on-surface shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Bulk Footer */}
          <div className="pt-4 mt-4 border-t border-hairline flex items-center justify-between gap-4 shrink-0">
            <div className="flex items-center gap-2.5">
              <Checkbox
                id="pupil-bulk-skip-duplicates"
                checked={skipDuplicates}
                onCheckedChange={setSkipDuplicates}
              />
              <label
                htmlFor="pupil-bulk-skip-duplicates"
                className="text-xs font-medium text-on-surface-variant cursor-pointer select-none"
              >
                Duplikate überspringen
              </label>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={
                loading ||
                parsingFile ||
                importCount === 0 ||
                hasTooLongName ||
                exceedsMaxBatch
              }
              onClick={handleBulkImport}
              className="rounded-full px-5 py-2.5"
            >
              {importCount > 0 ? `${importCount} Schüler importieren` : 'Schüler importieren'}
            </Button>
          </div>
        </TabPanel>
      )}
    </Dialog>
  );
};
