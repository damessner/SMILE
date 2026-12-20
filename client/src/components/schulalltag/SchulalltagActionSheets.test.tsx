import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SchulalltagActionSheets } from './SchulalltagActionSheets';

const baseProps = {
  activeCardModal: null,
  onCloseCardModal: vi.fn(),
  submittingCard: false,
  onConfirmCard: vi.fn(),
  redCardTarget: null,
  onCloseRedCard: vi.fn(),
  submittingRedCard: false,
  onConfirmRedCard: vi.fn(),
  timeoutTarget: null,
  onCloseTimeout: vi.fn(),
  submittingTimeout: false,
  onConfirmTimeout: vi.fn(),
};

describe('SchulalltagActionSheets mandatory field semantics', () => {
  it('exposes required and aria-required="true" on the green/yellow card note textarea', () => {
    render(
      <SchulalltagActionSheets
        {...baseProps}
        activeCardModal={{
          cardType: 'yellow',
          targets: [{ pupilId: 1, pupilName: 'Anna Muster', classId: 2, className: '2A' }],
        }}
      />,
    );

    const textarea = screen.getByLabelText(
      /Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i,
    );
    expect(textarea).toBeRequired();
    expect(textarea).toHaveAttribute('aria-required', 'true');
  });

  it('exposes required and aria-required="true" on the red card step-2 incident textarea', () => {
    render(
      <SchulalltagActionSheets
        {...baseProps}
        redCardTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          classId: 2,
          className: '2A',
          deductions: [],
          pendingNote: null,
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i }));

    const textarea = screen.getByLabelText(
      /Was ist passiert\? Freitext-Vorfallsbeschreibung \(zwingend erforderlich\):/i,
    );
    expect(textarea).toBeRequired();
    expect(textarea).toHaveAttribute('aria-required', 'true');
  });

  it('marks Time-Out task textarea required when no tag is selected and optional for Cool-Down', () => {
    const { rerender } = render(
      <SchulalltagActionSheets
        {...baseProps}
        timeoutTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          kind: 'timeout',
          classId: 2,
          className: '2A',
        }}
      />,
    );

    const timeoutTextarea = screen.getByLabelText(
      /Arbeitsauftrag für das Time-Out \(zwingend erforderlich\):/i,
    );
    expect(timeoutTextarea).toBeRequired();
    expect(timeoutTextarea).toHaveAttribute('aria-required', 'true');

    rerender(
      <SchulalltagActionSheets
        {...baseProps}
        timeoutTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          kind: 'cooldown',
          classId: 2,
          className: '2A',
        }}
      />,
    );

    const cooldownTextarea = screen.getByLabelText(/Notiz \/ Beobachtung \(optional\):/i);
    expect(cooldownTextarea).not.toBeRequired();
    expect(cooldownTextarea).not.toHaveAttribute('aria-required');
  });
});
