import { useRef, useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { focusSafeTarget, useFocusHandoff, useFocusOnChange } from './useFocusHandoff';

function ViewSwitchHarness({ inertTarget = false }: { inertTarget?: boolean }) {
  const [view, setView] = useState<'a' | 'b'>('a');
  const inputARef = useRef<HTMLInputElement>(null);
  const inputBRef = useRef<HTMLInputElement>(null);
  const activeRef = view === 'a' ? inputARef : inputBRef;

  useFocusOnChange(view, activeRef);

  return (
    <div>
      {view === 'a' ? (
        <div>
          <input ref={inputARef} aria-label="Feld A" />
          <button type="button" onClick={() => setView('b')}>
            Zu Ansicht B
          </button>
        </div>
      ) : (
        <div inert={inertTarget || undefined}>
          <input ref={inputBRef} aria-label="Feld B" />
          <button type="button" onClick={() => setView('a')}>
            Zu Ansicht A
          </button>
        </div>
      )}
    </div>
  );
}

function HandoffButtonHarness() {
  const targetRef = useRef<HTMLButtonElement>(null);
  const handoffFocus = useFocusHandoff(targetRef);

  return (
    <div>
      <button ref={targetRef} type="button">
        Ziel
      </button>
      <button type="button" onClick={handoffFocus}>
        Übergabe
      </button>
    </div>
  );
}

describe('focusSafeTarget', () => {
  it('focuses connected, non-inert, enabled elements and returns true', () => {
    render(<button type="button">Aktiv</button>);
    const button = screen.getByRole('button', { name: 'Aktiv' });

    expect(focusSafeTarget(button)).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('skips null, disconnected, inert, hidden, and disabled targets without moving focus', () => {
    render(
      <div>
        <button type="button">Vorheriger Fokus</button>
        <div data-testid="inert-wrapper" inert={true}>
          <button type="button">Inert Kind</button>
        </div>
        <div hidden>
          <button type="button">Verstecktes Kind</button>
        </div>
        <button type="button" disabled>
          Deaktiviert
        </button>
      </div>,
    );

    const prior = screen.getByRole('button', { name: 'Vorheriger Fokus' });
    prior.focus();
    expect(document.activeElement).toBe(prior);

    const disconnected = document.createElement('button');
    const inertWrapper = screen.getByTestId('inert-wrapper');
    inertWrapper.setAttribute('inert', '');
    const inertChild = inertWrapper.querySelector('button')!;
    const hiddenChild = screen.getByRole('button', { name: 'Verstecktes Kind', hidden: true });
    const disabledBtn = screen.getByRole('button', { name: 'Deaktiviert' });

    expect(focusSafeTarget(null)).toBe(false);
    expect(focusSafeTarget(undefined)).toBe(false);
    expect(focusSafeTarget(disconnected)).toBe(false);
    expect(focusSafeTarget(inertChild)).toBe(false);
    expect(focusSafeTarget(hiddenChild)).toBe(false);
    expect(focusSafeTarget(disabledBtn)).toBe(false);
    expect(document.activeElement).toBe(prior);
  });
});

describe('useFocusOnChange', () => {
  it('skips initial mount and moves focus when the tracked value changes', async () => {
    const user = userEvent.setup();
    render(<ViewSwitchHarness />);

    const fieldA = screen.getByLabelText('Feld A');
    expect(document.activeElement).not.toBe(fieldA);

    const toB = screen.getByRole('button', { name: 'Zu Ansicht B' });
    toB.focus();
    await user.keyboard('{Enter}');

    const fieldB = screen.getByLabelText('Feld B');
    expect(document.activeElement).toBe(fieldB);

    const toA = screen.getByRole('button', { name: 'Zu Ansicht A' });
    toA.focus();
    await user.keyboard('{Enter}');

    expect(document.activeElement).toBe(screen.getByLabelText('Feld A'));
  });

  it('does not focus targets inside an inert container on view change', async () => {
    const user = userEvent.setup();
    render(<ViewSwitchHarness inertTarget />);

    const toB = screen.getByRole('button', { name: 'Zu Ansicht B' });
    toB.focus();
    await user.keyboard('{Enter}');

    const fieldB = screen.getByLabelText('Feld B');
    expect(document.activeElement).not.toBe(fieldB);
  });
});

describe('useFocusHandoff', () => {
  it('returns a callback that moves focus to the target ref', async () => {
    const user = userEvent.setup();
    render(<HandoffButtonHarness />);

    const trigger = screen.getByRole('button', { name: 'Übergabe' });
    await user.click(trigger);

    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ziel' }));
  });
});
