import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TimeoutNoteEditor } from './TimeoutNoteEditor';
import { appendAssignmentPreset, canEditTimeout } from './timeoutPresets';

const { updateTimeoutMock, toastSuccessMock, toastErrorMock } = vi.hoisted(() => ({
  updateTimeoutMock: vi.fn(),
  toastSuccessMock: vi.fn(),
  toastErrorMock: vi.fn(),
}));

vi.mock('../../services/api', () => ({
  updateTimeout: updateTimeoutMock,
}));

vi.mock('../Toast', () => ({
  useOptionalToast: () => ({
    success: toastSuccessMock,
    error: toastErrorMock,
    info: vi.fn(),
  }),
}));

describe('timeoutPresets helpers', () => {
  it('inserts or appends preset text cleanly', () => {
    expect(appendAssignmentPreset('', 'Arbeitsblatt fertigstellen')).toBe(
      'Arbeitsblatt fertigstellen',
    );
    expect(appendAssignmentPreset('Buch S. 42', 'Arbeitsblatt fertigstellen')).toBe(
      'Buch S. 42, Arbeitsblatt fertigstellen',
    );
    // Avoids duplicating an already-present preset
    expect(
      appendAssignmentPreset('Arbeitsblatt fertigstellen', 'Arbeitsblatt fertigstellen'),
    ).toBe('Arbeitsblatt fertigstellen');
  });

  it('enforces canEditTimeout permissions and blocks viewAs mode', () => {
    const item = { sent_by_teacher_id: 42 };
    expect(
      canEditTimeout(item, { id: 'u1', username: 't', role: 'teacher', teacherId: 42 }),
    ).toBe(true);
    expect(
      canEditTimeout(item, { id: 'u2', username: 'o', role: 'teacher', teacherId: 7 }),
    ).toBe(false);
    expect(
      canEditTimeout(item, { id: 'u2', username: 'kv', role: 'teacher', teacherId: 7 }, true),
    ).toBe(true);
    expect(
      canEditTimeout(item, { id: 'u3', username: 'sl', role: 'head_teacher', teacherId: 5 }),
    ).toBe(true);
    expect(
      canEditTimeout(item, { id: 'u4', username: 'adm', role: 'admin' }),
    ).toBe(true);
    expect(
      canEditTimeout(item, {
        id: 'u1',
        username: 't',
        role: 'teacher',
        teacherId: 42,
        viewAs: true,
      }),
    ).toBe(false);
  });
});

describe('TimeoutNoteEditor', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateTimeoutMock.mockResolvedValue({ success: true });
  });

  it('inserts a preset chip into the assignment textarea and saves via PATCH', async () => {
    const onSaved = vi.fn();
    render(
      <TimeoutNoteEditor
        timeoutId="to-1"
        kind="timeout"
        status="active"
        taskAssignment="Buch S. 42"
        tagId={null}
        canEdit
        isEditing
        onStartEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Arbeitsblatt fertigstellen' }));
    const textarea = screen.getByLabelText('Arbeitsauftrag bearbeiten') as HTMLTextAreaElement;
    expect(textarea.value).toBe('Buch S. 42, Arbeitsblatt fertigstellen');

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    await waitFor(() => {
      expect(updateTimeoutMock).toHaveBeenCalledWith('to-1', {
        taskAssignment: 'Buch S. 42, Arbeitsblatt fertigstellen',
        tagId: null,
      });
    });
    expect(onSaved).toHaveBeenCalled();
    expect(toastSuccessMock).toHaveBeenCalled();
  });

  it('allows editing resolutionNote on resolved timeouts', async () => {
    const onSaved = vi.fn();
    render(
      <TimeoutNoteEditor
        timeoutId="to-2"
        kind="timeout"
        status="resolved"
        taskAssignment="Mathematik-Übungsblatt Nr. 3"
        resolutionNote="Alt"
        canEdit
        isEditing
        onStartEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Arbeitsauftrag ruhig erledigt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }));

    await waitFor(() => {
      expect(updateTimeoutMock).toHaveBeenCalledWith('to-2', {
        taskAssignment: 'Mathematik-Übungsblatt Nr. 3',
        tagId: null,
        resolutionNote: 'Arbeitsauftrag ruhig erledigt',
      });
    });
    expect(onSaved).toHaveBeenCalled();
  });

  it('disables save when assignment is blank and no tag is selected for a non-cooldown Time-Out', () => {
    render(
      <TimeoutNoteEditor
        timeoutId="to-3"
        kind="timeout"
        status="active"
        taskAssignment=""
        tagId={null}
        canEdit
        isEditing
        onStartEdit={vi.fn()}
        onCancelEdit={vi.fn()}
        onSaved={vi.fn()}
      />,
    );

    const saveBtn = screen.getByRole('button', { name: 'Speichern' }) as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
  });
});
