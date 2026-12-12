import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PupilManagerModal } from './PupilManagerModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import type { PupilWithData, SchoolClass } from '../types';

vi.mock('../services/api', () => ({
  addPupil: vi.fn(),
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
