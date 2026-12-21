import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '../ConfirmDialog';
import { ToastProvider } from '../Toast';
import { LernwerkstattIntakeModal } from './LernwerkstattIntakeModal';
import type { User } from '../../types';

const apiMocks = vi.hoisted(() => ({
  getTimeoutIntakeContext: vi.fn(),
  getPupilDayTimeouts: vi.fn(),
  sendToTimeout: vi.fn(),
  sendToCooldown: vi.fn(),
}));

vi.mock('../../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/api')>();
  return {
    ...actual,
    getTimeoutIntakeContext: apiMocks.getTimeoutIntakeContext,
    getPupilDayTimeouts: apiMocks.getPupilDayTimeouts,
    sendToTimeout: apiMocks.sendToTimeout,
    sendToCooldown: apiMocks.sendToCooldown,
  };
});

const CURRENT_USER: User = {
  id: 'u-lw',
  username: 'lw1',
  role: 'teacher',
  teacherId: 42,
  mustChangePassword: false,
  teacher: { id: 42, shortName: 'LW1', fullName: 'LW Aufsicht' },
};

function renderModal(onCreated = vi.fn(), onClose = vi.fn()) {
  return render(
    <ToastProvider>
      <ConfirmProvider>
        <LernwerkstattIntakeModal
          currentUser={CURRENT_USER}
          behaviorTags={[
            {
              id: 'tag-to-1',
              targetType: 'timeout',
              label: 'Unterrichtsstörung',
              sortOrder: 1,
              isActive: true,
              createdAt: '2026-12-01T08:00:00Z',
              updatedAt: '2026-12-01T08:00:00Z',
            },
          ]}
          onClose={onClose}
          onCreated={onCreated}
        />
      </ConfirmProvider>
    </ToastProvider>,
  );
}

describe('LernwerkstattIntakeModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMocks.getTimeoutIntakeContext.mockResolvedValue({
      date: '2026-12-18',
      dayOfWeek: 5,
      period: 3,
      periodInfo: { period: 3, start: '09:45', end: '10:35' },
      isSchoolHours: true,
      canSelectSender: true,
      pupils: [
        { id: 101, fullName: 'Lukas Berger', classId: 3, className: '3a' },
        { id: 201, fullName: 'Clara Auer', classId: 1, className: '1a' },
      ],
      teachers: [
        { id: 42, shortName: 'LW1', fullName: 'LW Aufsicht' },
        { id: 77, shortName: 'MUE', fullName: 'Max Müller' },
        { id: 88, shortName: 'SCH', fullName: 'Stefan Schmidt' },
      ],
      dayLessons: [
        {
          classId: 3,
          period: 3,
          teacherId: 77,
          teacherShort: 'MUE',
          subjectCode: 'M',
          subjectName: 'Mathematik',
          room: '3A',
        },
        {
          classId: 3,
          period: 2,
          teacherId: 88,
          teacherShort: 'SCH',
          subjectCode: 'D',
          subjectName: 'Deutsch',
          room: '3A',
        },
      ],
    });
    apiMocks.getPupilDayTimeouts.mockResolvedValue({
      date: '2026-12-18',
      pupilId: 101,
      incidents: [],
    });
    apiMocks.sendToTimeout.mockResolvedValue({ success: true, incident: { id: 1 } });
    apiMocks.sendToCooldown.mockResolvedValue({ success: true, incident: { id: 2 } });
  });

  it('searches pupil, suggests teacher by current period timetable, allows teacher adaptation, and checks in immediately by default', async () => {
    const onCreated = vi.fn();
    const onClose = vi.fn();
    renderModal(onCreated, onClose);

    const search = await screen.findByLabelText('Schüler*in suchen');
    await userEvent.type(search, 'Lukas');
    await userEvent.click(screen.getByRole('button', { name: /Lukas Berger/ }));

    expect(screen.getByText('Klasse 3a')).toBeInTheDocument();
    const teacherSelect = screen.getByLabelText('Sendende Lehrkraft') as HTMLSelectElement;
    await waitFor(() => expect(teacherSelect.value).toBe('77'));
    expect(screen.getByText(/Stundenplan \(3\. Std\):/)).toBeInTheDocument();

    // Adapt teacher manually
    await userEvent.selectOptions(teacherSelect, '88');
    expect(teacherSelect.value).toBe('88');

    // Select behavior tag & submit (arrived immediately defaults to true)
    await userEvent.click(screen.getByRole('button', { name: 'Unterrichtsstörung' }));
    await userEvent.click(screen.getByRole('button', { name: /Im Raum eintragen/i }));

    await waitFor(() => {
      expect(apiMocks.sendToTimeout).toHaveBeenCalledWith(
        101,
        3,
        '',
        undefined,
        'tag-to-1',
        {
          sentByTeacherId: 88,
          arrived: true,
          confirmDuplicateDay: false,
        },
      );
    });
    expect(onCreated).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('warns and prompts when a pupil already has a Time-Out reported today', async () => {
    apiMocks.getPupilDayTimeouts.mockResolvedValue({
      date: '2026-12-18',
      pupilId: 101,
      incidents: [
        {
          id: 'to-55',
          pupilId: 101,
          classId: 3,
          status: 'active',
          sentAt: '2026-12-18T08:45:00.000Z',
          retroactive: false,
          taskAssignment: 'Mathe stören',
          sentByTeacherId: 77,
          sentByTeacherShort: 'MUE',
          sentByTeacherName: 'Max Müller',
        },
      ],
    });

    renderModal();
    const search = await screen.findByLabelText('Schüler*in suchen');
    await userEvent.type(search, 'Lukas');
    await userEvent.click(screen.getByRole('button', { name: /Lukas Berger/ }));

    expect(await screen.findByText(/Heute bereits 1× für Time-Out gemeldet/)).toBeInTheDocument();

    await userEvent.type(
      screen.getByPlaceholderText(/z\. B\. Arbeitsblatt S\. 18/),
      'Zweiter Vorfall',
    );
    await userEvent.click(screen.getByRole('button', { name: /Im Raum eintragen/i }));

    expect(
      await screen.findByText(/Handelt es sich um denselben Vorfall\?/),
    ).toBeInTheDocument();

    await userEvent.click(
      screen.getByRole('button', { name: /Nein, weiterer Vorfall/i }),
    );

    await waitFor(() => {
      expect(apiMocks.sendToTimeout).toHaveBeenCalledWith(
        101,
        3,
        'Zweiter Vorfall',
        undefined,
        undefined,
        {
          sentByTeacherId: 77,
          arrived: true,
          confirmDuplicateDay: true,
        },
      );
    });
  });
});
