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

    const textarea = screen.getByLabelText(/Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i);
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

describe('SchulalltagActionSheets dirty-dismiss guard', () => {
  it('closes immediately when the card note is empty or whitespace-only', () => {
    const onCloseCardModal = vi.fn();
    render(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseCardModal={onCloseCardModal}
        activeCardModal={{
          cardType: 'yellow',
          targets: [{ pupilId: 1, pupilName: 'Anna Muster', classId: 2, className: '2A' }],
        }}
      />,
    );

    const textarea = screen.getByLabelText(/Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i);
    fireEvent.change(textarea, { target: { value: '   ' } });
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onCloseCardModal).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('guards dirty card modal on Escape and Close, cancels banner on double Escape or Weiter bearbeiten, and closes on Entwurf verwerfen', () => {
    const onCloseCardModal = vi.fn();
    render(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseCardModal={onCloseCardModal}
        activeCardModal={{
          cardType: 'yellow',
          targets: [{ pupilId: 1, pupilName: 'Anna Muster', classId: 2, className: '2A' }],
        }}
      />,
    );

    const textarea = screen.getByLabelText(/Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i);
    fireEvent.change(textarea, { target: { value: 'Wiederholte Störung' } });

    // First Escape reveals inline discard banner
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseCardModal).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    // Second Escape cancels confirmation and keeps draft intact
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseCardModal).not.toHaveBeenCalled();
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();
    expect(textarea).toHaveValue('Wiederholte Störung');

    // Clicking Close reveals banner; Weiter bearbeiten keeps draft
    fireEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();
    expect(textarea).toHaveValue('Wiederholte Störung');

    // Clicking Abbrechen reveals banner; Entwurf verwerfen closes modal
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onCloseCardModal).toHaveBeenCalledTimes(1);
  });

  it('resets discard banner when textarea is cleared back to whitespace and blocks dismissal while submitting', () => {
    const onCloseCardModal = vi.fn();
    const activeCardModal = {
      cardType: 'yellow' as const,
      targets: [{ pupilId: 1, pupilName: 'Anna Muster', classId: 2, className: '2A' }],
    };

    const { rerender } = render(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseCardModal={onCloseCardModal}
        activeCardModal={activeCardModal}
      />,
    );

    const textarea = screen.getByLabelText(/Begründung \/ Freitext-Notiz \(zwingend erforderlich\)/i);
    fireEvent.change(textarea, { target: { value: 'Entwurf' } });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    // Clearing back to whitespace resets confirmation
    fireEvent.change(textarea, { target: { value: '   ' } });
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();

    // While submitting, Escape and buttons are blocked
    rerender(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseCardModal={onCloseCardModal}
        activeCardModal={activeCardModal}
        submittingCard
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseCardModal).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Schließen' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Abbrechen' })).toBeDisabled();
  });

  it('keeps redCardNote intact when navigating from Step 2 back to Step 1 and guards dismissal', () => {
    const onCloseRedCard = vi.fn();
    render(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseRedCard={onCloseRedCard}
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
    fireEvent.change(textarea, { target: { value: 'Schwerer Vorfall im Gang' } });

    // Navigate back to Step 1 — draft stays intact and guards close
    fireEvent.click(screen.getByRole('button', { name: 'Zurück' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseRedCard).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    fireEvent.click(screen.getByRole('button', { name: /Ja, weiter zur Vorfallsbeschreibung/i }));
    expect(
      screen.getByLabelText(
        /Was ist passiert\? Freitext-Vorfallsbeschreibung \(zwingend erforderlich\):/i,
      ),
    ).toHaveValue('Schwerer Vorfall im Gang');
  });

  it('guards dirty timeout and release sheets', () => {
    const onCloseTimeout = vi.fn();
    const onCloseRelease = vi.fn();

    const { rerender } = render(
      <SchulalltagActionSheets
        {...baseProps}
        onCloseTimeout={onCloseTimeout}
        timeoutTarget={{
          pupilId: 1,
          pupilName: 'Anna Muster',
          kind: 'timeout',
          classId: 2,
          className: '2A',
        }}
      />,
    );

    fireEvent.change(
      screen.getByLabelText(/Arbeitsauftrag für das Time-Out \(zwingend erforderlich\):/i),
      { target: { value: 'Mathe S. 12' } },
    );
    fireEvent.click(screen.getByRole('button', { name: 'Abbrechen' }));
    expect(onCloseTimeout).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onCloseTimeout).toHaveBeenCalledTimes(1);

    rerender(
      <SchulalltagActionSheets
        {...baseProps}
        releaseTarget={{
          id: 'rel-1',
          pupilName: 'Anna Muster',
          className: '2A',
          kind: 'timeout',
          taskAssignment: 'Mathe S. 12',
        }}
        releaseNote="Ruhig gearbeitet"
        onCloseRelease={onCloseRelease}
        onConfirmRelease={vi.fn()}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseRelease).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onCloseRelease).toHaveBeenCalledTimes(1);
  });
});
