import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PupilManagerModal } from './PupilManagerModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import * as api from '../services/api';
import type { PupilWithData, SchoolClass } from '../types';

vi.mock('../services/api', () => ({
  addPupil: vi.fn(),
  bulkAddPupils: vi.fn(),
  updatePupil: vi.fn(),
  archivePupil: vi.fn(),
}));

const CLASSES: SchoolClass[] = [
  { id: 1, name: '3a', grade: 3 },
  { id: 2, name: '3b', grade: 3 },
];

const PUPILS: PupilWithData[] = [
  {
    id: 10,
    fullName: 'Anna Muster',
    classId: 1,
    evaluations: [],
    finalRank: null,
  } as unknown as PupilWithData,
  {
    id: 11,
    fullName: 'Ben Beispiel',
    classId: 1,
    evaluations: [],
    finalRank: null,
  } as unknown as PupilWithData,
];

function renderModal(onClose = vi.fn()) {
  const onPupilsChanged = vi.fn();
  render(
    <ToastProvider>
      <ConfirmProvider>
        <PupilManagerModal
          currentClass={CLASSES[0]!}
          classes={CLASSES}
          pupils={PUPILS}
          onPupilsChanged={onPupilsChanged}
          onClose={onClose}
        />
      </ConfirmProvider>
    </ToastProvider>,
  );
  return { onClose, onPupilsChanged };
}

describe('PupilManagerModal inline edit and stacked ConfirmDialog accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('focuses the inline name input, cancels only inline edit on Escape from input or select, and restores focus to the edit button', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();

    const editButtons = screen.getAllByRole('button', { name: 'Bearbeiten / Klasse wechseln' });
    await user.click(editButtons[0]!);

    const nameInput = screen.getByLabelText('Schülername');
    expect(nameInput).toHaveFocus();

    // Escape from input cancels only inline edit, keeps modal open, and restores focus to edit button
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Schülername')).not.toBeInTheDocument();
    const restoredEditButtons = screen.getAllByRole('button', {
      name: 'Bearbeiten / Klasse wechseln',
    });
    expect(restoredEditButtons[0]).toHaveFocus();

    // Re-enter edit mode and press Escape from the class <select>
    await user.click(restoredEditButtons[0]!);
    const classSelect = screen.getByLabelText('Klasse');
    classSelect.focus();
    expect(classSelect).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('Klasse')).not.toBeInTheDocument();
    expect(
      screen.getAllByRole('button', { name: 'Bearbeiten / Klasse wechseln' })[0],
    ).toHaveFocus();

    // A second Escape now closes the modal
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks PupilManagerModal inert when ConfirmDialog opens over it, routes Escape only to ConfirmDialog, and restores parent interactivity', async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();

    const pupilDialog = screen.getByRole('dialog', { name: 'Schülerverwaltung' });
    const pupilPortalRoot = pupilDialog.parentElement!;
    expect(pupilPortalRoot.parentElement).toBe(document.body);
    expect(pupilPortalRoot).not.toHaveAttribute('inert');
    expect(pupilPortalRoot).not.toHaveAttribute('aria-hidden');

    const archiveButtons = screen.getAllByRole('button', { name: 'Archivieren' });
    await user.click(archiveButtons[0]!);

    const confirmDialog = await screen.findByRole('alertdialog', {
      name: 'Schüler*in archivieren?',
    });
    expect(confirmDialog.parentElement?.parentElement).toBe(document.body);
    expect(pupilPortalRoot).toHaveAttribute('inert');
    expect(pupilPortalRoot).toHaveAttribute('aria-hidden', 'true');

    // Escape closes ConfirmDialog only, restores parent interactivity and focus
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(pupilPortalRoot).not.toHaveAttribute('inert');
    expect(pupilPortalRoot).not.toHaveAttribute('aria-hidden');
    expect(archiveButtons[0]).toHaveFocus();
  });
});

describe('PupilManagerModal Massenimport tab', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('switches to Massenimport, previews pasted names with duplicates, allows removing a row, and imports in one API call', async () => {
    const user = userEvent.setup();
    vi.mocked(api.bulkAddPupils).mockResolvedValue({
      pupils: [
        { id: 101, classId: 1, fullName: 'Lukas Gruber', isArchived: false },
        { id: 102, classId: 1, fullName: 'Hannah Bauer', isArchived: false },
      ],
      createdCount: 2,
      skippedCount: 0,
      skippedNames: [],
    });

    const { onPupilsChanged } = renderModal();

    const bulkTab = screen.getByRole('tab', { name: 'Massenimport' });
    await user.click(bulkTab);
    expect(bulkTab).toHaveAttribute('aria-selected', 'true');

    const textarea = screen.getByLabelText('Oder Namen einfügen (ein Name pro Zeile)');
    fireEvent.change(textarea, {
      target: {
        value: 'Schülername\nLukas Gruber\nAnna Muster\nTobias Moser\nHannah Bauer\nLukas Gruber\n',
      },
    });

    // Existing pupil duplicate + batch duplicate flagged
    expect(screen.getByText('Bereits in Klasse 3a')).toBeInTheDocument();
    expect(screen.getByText('Doppelt in Liste')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '3 Schüler importieren' })).toBeInTheDocument();

    // Remove Tobias Moser from preview
    await user.click(screen.getByRole('button', { name: 'Tobias Moser entfernen' }));
    expect(screen.queryByText('Tobias Moser')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 Schüler importieren' })).toBeInTheDocument();

    // Submit bulk import (skipDuplicates checked by default)
    await user.click(screen.getByRole('button', { name: '2 Schüler importieren' }));

    await waitFor(() => {
      expect(api.bulkAddPupils).toHaveBeenCalledTimes(1);
    });
    expect(api.bulkAddPupils).toHaveBeenCalledWith(1, ['Lukas Gruber', 'Hannah Bauer'], true);
    expect(onPupilsChanged).toHaveBeenCalledTimes(1);
    expect((await screen.findAllByText(/2 Schüler importiert/i)).length).toBeGreaterThan(0);
  });

  it('imports 25 pasted names in one API call', async () => {
    const user = userEvent.setup();
    const names = Array.from({ length: 25 }, (_, i) => `Schüler ${i + 1}`);
    vi.mocked(api.bulkAddPupils).mockResolvedValue({
      pupils: names.map((fullName, i) => ({ id: 200 + i, classId: 1, fullName, isArchived: false })),
      createdCount: 25,
      skippedCount: 0,
      skippedNames: [],
    });

    renderModal();
    await user.click(screen.getByRole('tab', { name: 'Massenimport' }));

    const textarea = screen.getByLabelText('Oder Namen einfügen (ein Name pro Zeile)');
    fireEvent.change(textarea, { target: { value: names.join('\n') } });

    const submitButton = screen.getByRole('button', { name: '25 Schüler importieren' });
    await user.click(submitButton);

    await waitFor(() => {
      expect(api.bulkAddPupils).toHaveBeenCalledWith(1, names, true);
    });
  });

  it('loads a UTF-8 CSV file with umlauts into the preview list', async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole('tab', { name: 'Massenimport' }));

    const csvContent = 'Vorname;Nachname\nJürgen;Österreich\nBärbel;Weiß\n';
    const file = new File([csvContent], 'klasse3a.csv', { type: 'text/csv' });
    const fileInput = screen.getByLabelText('CSV- oder Excel-Datei auswählen');

    fireEvent.change(fileInput, { target: { files: [file] } });

    expect(await screen.findByText('Jürgen Österreich')).toBeInTheDocument();
    expect(screen.getByText('Bärbel Weiß')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '2 Schüler importieren' })).toBeInTheDocument();
  });
});
