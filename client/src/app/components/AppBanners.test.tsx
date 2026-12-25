import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WebUntisOutboxResponse } from '../../services/api';
import { AppBanners } from './AppBanners';

function makeOutbox(overrides: Partial<WebUntisOutboxResponse> = {}): WebUntisOutboxResponse {
  return {
    items: [
      {
        id: 'ob-1',
        kind: 'classreg_upsert',
        status: 'failed',
        attempts: 1,
        maxAttempts: 8,
        lastError: 'Kein persönliches WebUntis-Konto verknüpft.',
        nextAttemptAt: '2026-12-11T10:00:00Z',
        createdAt: '2026-12-11T09:55:00Z',
        date: '2026-12-11',
        time: '09:55',
        eventKind: 'yellow',
        text: '[Gelbe Karte] Störung',
      },
    ],
    pendingCount: 0,
    failedCount: 2,
    ...overrides,
  };
}

describe('AppBanners WebUntis sync error banner', () => {
  it('renders nothing when failedCount is 0', () => {
    render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        webUntisOutbox={makeOutbox({ failedCount: 0, pendingCount: 1, items: [] })}
        webUntisAccountConnected={true}
        onRetryWebUntisOutbox={vi.fn()}
        onOpenWebUntisConnect={vi.fn()}
      />,
    );

    expect(screen.queryByText(/WebUntis-Synchronisation/)).toBeNull();
  });

  it('shows failed count, pending count, lastError, and WebUntis verknüpfen when disconnected', () => {
    const onOpenConnect = vi.fn();
    const onRetry = vi.fn();
    render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        webUntisOutbox={makeOutbox({ failedCount: 2, pendingCount: 1 })}
        webUntisAccountConnected={false}
        onRetryWebUntisOutbox={onRetry}
        onOpenWebUntisConnect={onOpenConnect}
      />,
    );

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('WebUntis-Synchronisation: 2 fehlgeschlagen, 1 ausstehend');
    expect(alert).toHaveTextContent('Letzter Fehler: Kein persönliches WebUntis-Konto verknüpft.');

    expect(screen.queryByRole('button', { name: /Erneut senden/ })).toBeNull();
    const connectBtn = screen.getByRole('button', { name: 'WebUntis verknüpfen' });
    fireEvent.click(connectBtn);
    expect(onOpenConnect).toHaveBeenCalledTimes(1);
  });

  it('shows Erneut senden with spinner when connected and omits WebUntis verknüpfen for non-auth errors', () => {
    const onRetry = vi.fn();
    const { rerender } = render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        webUntisOutbox={makeOutbox({
          failedCount: 1,
          items: [
            {
              ...makeOutbox().items[0]!,
              lastError: 'WebUntis ist vorübergehend nicht erreichbar.',
            },
          ],
        })}
        webUntisAccountConnected={true}
        retryingWebUntisOutbox={false}
        onRetryWebUntisOutbox={onRetry}
        onOpenWebUntisConnect={vi.fn()}
      />,
    );

    const retryBtn = screen.getByRole('button', { name: 'Erneut senden' });
    expect(screen.queryByRole('button', { name: 'WebUntis verknüpfen' })).toBeNull();
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        webUntisOutbox={makeOutbox({ failedCount: 1 })}
        webUntisAccountConnected={true}
        retryingWebUntisOutbox={true}
        onRetryWebUntisOutbox={onRetry}
        onOpenWebUntisConnect={vi.fn()}
      />,
    );

    const loadingBtn = screen.getByRole('button', { name: 'Sende erneut…' });
    expect(loadingBtn).toBeDisabled();
    // Auth error while connected shows both Erneut senden and WebUntis verknüpfen
    expect(screen.getByRole('button', { name: 'WebUntis verknüpfen' })).toBeInTheDocument();
  });

  it('shows Erneut senden and Details anzeigen when disconnected but canRetryAny is true via service-account fallback', () => {
    const onRetry = vi.fn();
    const onOpenDrawer = vi.fn();
    render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        webUntisOutbox={makeOutbox({
          failedCount: 1,
          canRetryAny: true,
          serviceAccountAvailable: true,
        })}
        webUntisAccountConnected={false}
        onRetryWebUntisOutbox={onRetry}
        onOpenWebUntisConnect={vi.fn()}
        onOpenWebUntisDrawer={onOpenDrawer}
      />,
    );

    const detailsBtn = screen.getByRole('button', { name: 'Details anzeigen' });
    fireEvent.click(detailsBtn);
    expect(onOpenDrawer).toHaveBeenCalledTimes(1);

    const retryBtn = screen.getByRole('button', { name: 'Erneut senden' });
    fireEvent.click(retryBtn);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('AppBanners yellow-card alert banner', () => {
  it('renders active yellowAlerts, triggers callbacks, and can be dismissed', () => {
    const onSelectYellowAlert = vi.fn();
    const onOpenKvDigest = vi.fn();
    const alerts = [
      { pupil_id: 10, pupil_name: 'Lukas Gruber', class_id: 3, class_name: '3a', yellow_count: 2 },
      { pupil_id: 11, pupil_name: 'Mia Hofer', class_id: 3, class_name: '3a', yellow_count: 2 },
    ];

    const { rerender } = render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={alerts}
        onRetryAlerts={vi.fn()}
        onSelectYellowAlert={onSelectYellowAlert}
        onOpenKvDigest={onOpenKvDigest}
        isLockedByConference={false}
      />,
    );

    const banner = screen.getByTestId('yellow-card-alert-banner');
    expect(banner).toHaveTextContent('Gelbe-Karten-Hinweis · 2 Schüler*innen ab 2 Gelben Karten');

    const pupilBtn = screen.getByRole('button', { name: 'Lukas Gruber (3a · 2 Gelbe)' });
    fireEvent.click(pupilBtn);
    expect(onSelectYellowAlert).toHaveBeenCalledWith(alerts[0]);

    const kvBtn = screen.getByRole('button', { name: 'KV-Übersicht öffnen' });
    fireEvent.click(kvBtn);
    expect(onOpenKvDigest).toHaveBeenCalledTimes(1);

    // Dismissing hides the banner for the current alert set
    fireEvent.click(screen.getByRole('button', { name: 'Hinweis schließen' }));
    expect(screen.queryByTestId('yellow-card-alert-banner')).toBeNull();

    // New alert count causes the banner to reappear
    rerender(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[{ ...alerts[0]!, yellow_count: 3 }, alerts[1]!]}
        onRetryAlerts={vi.fn()}
        onSelectYellowAlert={onSelectYellowAlert}
        onOpenKvDigest={onOpenKvDigest}
        isLockedByConference={false}
      />,
    );
    expect(screen.getByTestId('yellow-card-alert-banner')).toBeInTheDocument();
  });
});
