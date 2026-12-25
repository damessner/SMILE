import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ConfirmProvider, useConfirm, type ConfirmOptions } from './ConfirmDialog';

function ConfirmHarness({ options }: { options: ConfirmOptions }) {
  const confirm = useConfirm();
  const [result, setResult] = useState<string>('pending');

  return (
    <div>
      <button
        type="button"
        onClick={async () => {
          const ok = await confirm(options);
          setResult(ok ? 'confirmed' : 'cancelled');
        }}
      >
        Trigger confirm
      </button>
      <span data-testid="confirm-result">{result}</span>
    </div>
  );
}

describe('ConfirmDialog accessibility', () => {
  it('uses alertdialog role, focuses Cancel for tone="danger", traps Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ConfirmHarness
          options={{
            title: 'Eintrag löschen?',
            message: 'Diese Aktion kann nicht rückgängig gemacht werden.',
            confirmLabel: 'Löschen',
            cancelLabel: 'Abbrechen',
            tone: 'danger',
          }}
        />
      </ConfirmProvider>,
    );

    const trigger = screen.getByRole('button', { name: 'Trigger confirm' });
    await user.click(trigger);

    const dialog = screen.getByRole('alertdialog', { name: 'Eintrag löschen?' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-describedby', 'confirm-message');
    expect(dialog.parentElement?.className).toContain('z-[110]');
    expect(screen.getByRole('heading', { level: 2, name: 'Eintrag löschen?' })).toHaveAttribute(
      'id',
      'confirm-title',
    );

    const cancelBtn = screen.getByRole('button', { name: 'Abbrechen' });
    const confirmBtn = screen.getByRole('button', { name: 'Löschen' });
    expect(cancelBtn).toHaveFocus();

    // Tab cycles strictly between Cancel and Confirm
    await user.tab();
    expect(confirmBtn).toHaveFocus();
    await user.tab();
    expect(cancelBtn).toHaveFocus();

    // Escape cancels and restores focus to trigger
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-result')).toHaveTextContent('cancelled');
    expect(trigger).toHaveFocus();
  });

  it('focuses Confirm button for tone="default" and omits aria-describedby when no message is given', async () => {
    const user = userEvent.setup();
    render(
      <ConfirmProvider>
        <ConfirmHarness
          options={{
            title: 'Fortfahren?',
            confirmLabel: 'Weiter',
            tone: 'default',
          }}
        />
      </ConfirmProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Trigger confirm' }));

    const dialog = screen.getByRole('alertdialog', { name: 'Fortfahren?' });
    expect(dialog).not.toHaveAttribute('aria-describedby');
    expect(screen.getByRole('button', { name: 'Weiter' })).toHaveFocus();
  });
});
