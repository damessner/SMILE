import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { NotificationSettingsModal } from './NotificationSettingsModal';
import { ToastProvider } from './Toast';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  getNotificationPreferences: vi.fn(),
  saveNotificationPreferences: vi.fn(),
  updateMyRecoveryEmail: vi.fn(),
}));

const baseClass = {
  green: false,
  yellow: false,
  red: false,
  timeout: false,
  cooldown: false,
  weeklyDigest: false,
};

describe('NotificationSettingsModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getNotificationPreferences).mockResolvedValue({
      email: '',
      classes: [
        { ...baseClass, classId: 1, className: '1A' },
        { ...baseClass, classId: 2, className: '1B' },
      ],
    });
    vi.mocked(api.saveNotificationPreferences).mockResolvedValue({ success: true });
    vi.mocked(api.updateMyRecoveryEmail).mockResolvedValue({
      success: true,
      user: {
        id: 'u1',
        username: 'anna',
        email: 'anna.berger@schule.at',
        hasRecoveryEmail: true,
        role: 'teacher',
      },
    });
  });

  it('saves the selected event and class for the entered address', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={onClose} />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    const emailInput = screen.getByLabelText('Empfängeradresse');
    expect(emailInput).toHaveAccessibleDescription(/Nur für Schulpersonal bestimmt/i);
    await userEvent.type(emailInput, 'lehrer@example.at');
    await userEvent.click(screen.getByLabelText('1A: Time-Outs'));
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() => {
      expect(api.saveNotificationPreferences).toHaveBeenCalledWith({
        email: 'lehrer@example.at',
        subscriptions: [
          {
            classId: 1,
            green: false,
            yellow: false,
            red: false,
            timeout: true,
            cooldown: false,
            weeklyDigest: false,
          },
        ],
      });
    });
    expect(onClose).toHaveBeenCalled();
  });

  it('refuses to save a subscription without a valid address', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={onClose} />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    await userEvent.click(screen.getByLabelText('1A: Grüne Karten'));
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() => {
      expect(api.saveNotificationPreferences).not.toHaveBeenCalled();
    });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('can select a whole column at once', async () => {
    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={vi.fn()} />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    await userEvent.click(
      screen.getByTitle('Time-Outs: alle Klassen ein-/ausschalten'),
    );

    expect(screen.getByLabelText('1A: Time-Outs')).toBeChecked();
    expect(screen.getByLabelText('1B: Time-Outs')).toBeChecked();
  });

  it('disables Speichern, hides the empty table, and retries cleanly on load failure', async () => {
    vi.mocked(api.getNotificationPreferences)
      .mockRejectedValueOnce(new Error('Server nicht erreichbar. Bitte später erneut versuchen.'))
      .mockResolvedValueOnce({
        email: 'lehrkraft@schule.at',
        classes: [
          { ...baseClass, classId: 1, className: '1A', yellow: true },
        ],
      });

    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={vi.fn()} />
      </ToastProvider>,
    );

    expect(
      await screen.findByText('Benachrichtigungen konnten nicht geladen werden'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Server nicht erreichbar\. Bitte später erneut versuchen\. Ihre gespeicherten Einstellungen bleiben unverändert\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('lehrkraft@schule.at')).toBeDisabled();

    const saveBtn = screen.getByRole('button', { name: /Speichern/i });
    expect(saveBtn).toBeDisabled();
    expect(api.saveNotificationPreferences).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /Erneut laden/i }));

    expect(await screen.findByText('1A')).toBeInTheDocument();
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('lehrkraft@schule.at')).toHaveValue('lehrkraft@schule.at');
    expect(screen.getByPlaceholderText('lehrkraft@schule.at')).not.toBeDisabled();
    expect(screen.getByRole('button', { name: /Speichern/i })).not.toBeDisabled();
  });

  it('exposes dialog semantics, traps Tab, closes on Escape, and restores focus', async () => {
    const user = userEvent.setup();

    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <ToastProvider>
          <button type="button" onClick={() => setOpen(true)}>
            Benachrichtigungen öffnen
          </button>
          {open && <NotificationSettingsModal onClose={() => setOpen(false)} />}
        </ToastProvider>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Benachrichtigungen öffnen' });
    await user.click(trigger);

    await screen.findByText('1A');
    const dialog = screen.getByRole('dialog', { name: 'E-Mail & Passwort-Reset' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'notification-settings-title');

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    const saveBtn = screen.getByRole('button', { name: /Speichern/i });
    saveBtn.focus();
    await user.tab();
    expect(closeBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('marks email invalid with accessible error text and clears it when edited or all flags are cleared', async () => {
    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={vi.fn()} />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    const emailInput = screen.getByLabelText('Empfängeradresse');
    const flagCheckbox = screen.getByLabelText('1A: Grüne Karten');

    await userEvent.click(flagCheckbox);
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    expect(emailInput).toBeInvalid();
    expect(emailInput).toHaveAccessibleDescription(
      /Bitte eine gültige E-Mail-Adresse eingeben\./,
    );

    // Editing email clears the inline error
    await userEvent.type(emailInput, 'a');
    expect(emailInput).not.toHaveAttribute('aria-invalid');

    // Submitting again with invalid email re-triggers error; clearing all flags clears it
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));
    expect(emailInput).toBeInvalid();

    await userEvent.click(flagCheckbox);
    expect(emailInput).not.toHaveAttribute('aria-invalid');
  });

  it('exposes accessible table caption, column scopes, and class row headers', async () => {
    render(
      <ToastProvider>
        <NotificationSettingsModal onClose={vi.fn()} />
      </ToastProvider>,
    );

    const table = await screen.findByRole('table', {
      name: 'E-Mail-Benachrichtigungen pro Klasse',
    });
    const colHeaders = table.querySelectorAll('thead th[scope="col"]');
    expect(colHeaders.length).toBe(7);

    const rowHeaders = table.querySelectorAll('tbody th[scope="row"]');
    expect(rowHeaders).toHaveLength(2);
    expect(rowHeaders[0]).toHaveTextContent('1A');
    expect(rowHeaders[1]).toHaveTextContent('1B');

    for (const th of table.querySelectorAll('th')) {
      expect(th).toHaveAttribute('scope');
    }
  });

  it('saves recovery email and notification settings together via the single footer Speichern button', async () => {
    const onRecoveryEmailChanged = vi.fn();
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <NotificationSettingsModal
          currentUser={{
            id: 'u1',
            username: 'anna',
            email: null,
            hasRecoveryEmail: false,
            role: 'teacher',
          }}
          onRecoveryEmailChanged={onRecoveryEmailChanged}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    expect(screen.getByText('Keine Adresse hinterlegt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Adresse sichern/i })).not.toBeInTheDocument();

    const recoveryInput = screen.getByLabelText('Wiederherstellungs-E-Mail');
    await userEvent.type(recoveryInput, 'anna.berger@schule.at');
    await userEvent.click(
      screen.getByRole('button', { name: /Für Benachrichtigungen übernehmen/i }),
    );
    expect(screen.getByLabelText('Empfängeradresse')).toHaveValue('anna.berger@schule.at');

    await userEvent.click(screen.getByLabelText('1A: Time-Outs'));
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() =>
      expect(api.updateMyRecoveryEmail).toHaveBeenCalledWith('anna.berger@schule.at'),
    );
    expect(api.saveNotificationPreferences).toHaveBeenCalledWith({
      email: 'anna.berger@schule.at',
      subscriptions: [
        {
          classId: 1,
          green: false,
          yellow: false,
          red: false,
          timeout: true,
          cooldown: false,
          weeklyDigest: false,
        },
      ],
    });
    expect(onRecoveryEmailChanged).toHaveBeenCalledWith('anna.berger@schule.at');
    expect(onClose).toHaveBeenCalled();
  });

  it('persists recovery email via Speichern even when notification preferences failed to load', async () => {
    vi.mocked(api.getNotificationPreferences).mockRejectedValueOnce(
      new Error('Server nicht erreichbar.'),
    );
    const onRecoveryEmailChanged = vi.fn();
    const onClose = vi.fn();

    render(
      <ToastProvider>
        <NotificationSettingsModal
          currentUser={{
            id: 'u1',
            username: 'anna',
            email: null,
            hasRecoveryEmail: false,
            role: 'teacher',
          }}
          onRecoveryEmailChanged={onRecoveryEmailChanged}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    expect(
      await screen.findByText('Benachrichtigungen konnten nicht geladen werden'),
    ).toBeInTheDocument();
    const saveBtn = screen.getByRole('button', { name: /Speichern/i });
    expect(saveBtn).toBeDisabled();

    await userEvent.type(
      screen.getByLabelText('Wiederherstellungs-E-Mail'),
      'anna.berger@schule.at',
    );
    expect(saveBtn).toBeEnabled();

    await userEvent.click(saveBtn);

    await waitFor(() =>
      expect(api.updateMyRecoveryEmail).toHaveBeenCalledWith('anna.berger@schule.at'),
    );
    expect(api.saveNotificationPreferences).not.toHaveBeenCalled();
    expect(onRecoveryEmailChanged).toHaveBeenCalledWith('anna.berger@schule.at');
    expect(onClose).toHaveBeenCalled();
  });

  it('keeps dialog open on partial failure, commits recovery email, and shows inline notification error', async () => {
    vi.mocked(api.saveNotificationPreferences).mockRejectedValueOnce(
      new Error('Benachrichtigungsdienst vorübergehend nicht erreichbar.'),
    );
    const onRecoveryEmailChanged = vi.fn();
    const onClose = vi.fn();

    render(
      <ToastProvider>
        <NotificationSettingsModal
          currentUser={{
            id: 'u1',
            username: 'anna',
            email: null,
            hasRecoveryEmail: false,
            role: 'teacher',
          }}
          onRecoveryEmailChanged={onRecoveryEmailChanged}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    await userEvent.type(
      screen.getByLabelText('Wiederherstellungs-E-Mail'),
      'anna.berger@schule.at',
    );
    await userEvent.click(
      screen.getByRole('button', { name: /Für Benachrichtigungen übernehmen/i }),
    );
    await userEvent.click(screen.getByLabelText('1A: Grüne Karten'));
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    await waitFor(() =>
      expect(api.updateMyRecoveryEmail).toHaveBeenCalledWith('anna.berger@schule.at'),
    );
    expect(onRecoveryEmailChanged).toHaveBeenCalledWith('anna.berger@schule.at');
    expect(screen.getByText('Reset bereit')).toBeInTheDocument();
    expect(
      await screen.findByText('Benachrichtigungsdienst vorübergehend nicht erreichbar.'),
    ).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps recovery email disabled and skips updateMyRecoveryEmail in read-only viewAs mode', async () => {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <NotificationSettingsModal
          currentUser={{
            id: 'u1',
            username: 'anna',
            email: 'anna.berger@schule.at',
            hasRecoveryEmail: true,
            role: 'teacher',
            viewAs: true,
          }}
          onClose={onClose}
        />
      </ToastProvider>,
    );

    await screen.findByText('1A');
    expect(screen.getByLabelText('Wiederherstellungs-E-Mail')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /Speichern/i }));

    expect(api.updateMyRecoveryEmail).not.toHaveBeenCalled();
    expect(api.saveNotificationPreferences).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('applies scroll-padding-top on the overflow-y-auto modal body matching the sticky thead height plus buffer', async () => {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    const resizeCallbacks: Array<() => void> = [];
    class MockResizeObserver {
      private cb: () => void;
      constructor(cb: ResizeObserverCallback) {
        this.cb = () => cb([], this as unknown as ResizeObserver);
        resizeCallbacks.push(this.cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    let theadHeight = 44;
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        const height = this.tagName === 'THEAD' ? theadHeight : 0;
        return {
          height,
          width: 720,
          top: 0,
          left: 0,
          bottom: height,
          right: 720,
          x: 0,
          y: 0,
          toJSON: () => ({}),
        } as DOMRect;
      },
    );

    try {
      render(
        <ToastProvider>
          <NotificationSettingsModal onClose={vi.fn()} />
        </ToastProvider>,
      );

      const table = await screen.findByRole('table', {
        name: 'E-Mail-Benachrichtigungen pro Klasse',
      });
      const scrollBody = table.closest('.overflow-y-auto') as HTMLElement | null;
      expect(scrollBody).not.toBeNull();
      expect(scrollBody?.style.scrollPaddingTop).toBe('60px');

      theadHeight = 62;
      act(() => {
        for (const cb of resizeCallbacks) cb();
      });
      expect(scrollBody?.style.scrollPaddingTop).toBe('78px');
    } finally {
      rectSpy.mockRestore();
      vi.stubGlobal('ResizeObserver', OriginalResizeObserver);
    }
  });
});
