import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PrintReportModalShell } from './PrintReportModalShell';
import { PupilManagerModal } from './PupilManagerModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import { SchulalltagActionSheets } from './schulalltag/SchulalltagActionSheets';
import type { SchoolClass } from '../types';

vi.mock('../services/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/api')>();
  return {
    ...actual,
    createPupil: vi.fn(),
    updatePupil: vi.fn(),
    archivePupil: vi.fn(),
  };
});

describe('Normalized dialog heading levels', () => {
  it('renders PrintReportModalShell dialog title as h2', () => {
    render(
      <PrintReportModalShell
        title="Druckansicht Bericht"
        titleId="print-shell-test-title"
        onPrint={vi.fn()}
        onClose={vi.fn()}
      >
        <h3>Berichtstitel</h3>
      </PrintReportModalShell>,
    );

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Druckansicht Bericht',
    });
    expect(heading).toHaveAttribute('id', 'print-shell-test-title');
    expect(screen.getByRole('heading', { level: 3, name: 'Berichtstitel' })).toBeInTheDocument();
  });

  it('renders PupilManagerModal dialog title as h2', () => {
    const currentClass: SchoolClass = { id: 1, name: '3a', grade: 3 };
    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilManagerModal
            currentClass={currentClass}
            classes={[currentClass]}
            pupils={[]}
            onPupilsChanged={vi.fn()}
            onClose={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const heading = screen.getByRole('heading', {
      level: 2,
      name: 'Schülerverwaltung',
    });
    expect(heading).toHaveAttribute('id', 'pupil-manager-modal-title');
    expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
  });

  it('renders all three SchulalltagActionSheets dialogs with h2 titles', () => {
    const baseProps = {
      activeCardModal: null,
      onCloseCardModal: vi.fn(),
      cardNote: '',
      onCardNoteChange: vi.fn(),
      cardTagId: null,
      behaviorTags: [],
      submittingCard: false,
      onConfirmCard: vi.fn(),
      redCardTarget: null,
      onCloseRedCard: vi.fn(),
      redCardStep: 1 as const,
      onRedCardStepChange: vi.fn(),
      redCardNote: '',
      onRedCardNoteChange: vi.fn(),
      redCardTagId: null,
      submittingRedCard: false,
      onConfirmRedCard: vi.fn(),
      timeoutTarget: null,
      onCloseTimeout: vi.fn(),
      timeoutReason: '',
      onTimeoutReasonChange: vi.fn(),
      timeoutTask: '',
      onTimeoutTaskChange: vi.fn(),
      timeoutTagId: null,
      timeoutRetroactive: false,
      onTimeoutRetroactiveChange: vi.fn(),
      timeoutRetroDate: '2026-10-10',
      onTimeoutRetroDateChange: vi.fn(),
      timeoutRetroPeriod: 1,
      onTimeoutRetroPeriodChange: vi.fn(),
      submittingTimeout: false,
      onConfirmTimeout: vi.fn(),
    };

    const { rerender } = render(
      <SchulalltagActionSheets
        {...baseProps}
        activeCardModal={{
          cardType: 'green',
          targets: [{ pupilId: 1, pupilName: 'Anna Muster', classId: 1, className: '3a' }],
        }}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: /Grüne Karte vergeben/i }),
    ).toHaveAttribute('id', 'schulalltag-card-modal-title');

    rerender(
      <SchulalltagActionSheets
        {...baseProps}
        redCardTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          classId: 1,
          className: '3a',
          deductions: [],
          pendingNote: null,
        }}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: /Sicherheitswarnung: Rote Karte/i }),
    ).toHaveAttribute('id', 'schulalltag-redcard-modal-title');

    rerender(
      <SchulalltagActionSheets
        {...baseProps}
        timeoutTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          classId: 1,
          className: '3a',
          kind: 'timeout',
        }}
      />,
    );
    expect(
      screen.getByRole('heading', { level: 2, name: /Schüler\*in ins Time-Out/i }),
    ).toHaveAttribute('id', 'schulalltag-timeout-modal-title');
  });
});
