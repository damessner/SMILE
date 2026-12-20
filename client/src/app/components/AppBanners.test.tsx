import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { WebUntisOutboxResponse } from '../../services/api';
import type { HandoffAlert } from '../hooks/useHandoffAlerts';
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

function makeHandoffAlert(overrides: Partial<HandoffAlert> = {}): HandoffAlert {
  return {
    id: 'ha-1',
    status: 'no_show',
    pupilName: 'Lukas Berger',
    className: '3B',
    resolvedAt: '2026-12-18T08:18:00.000Z',
    resolutionNote: 'Nicht in der Lernwerkstatt erschienen · bitte Verbleib prüfen',
    resolvedByShort: null,
    ...overrides,
  };
}

describe('AppBanners Lernwerkstatt handoff alerts', () => {
  it('renders no_show (critical) and resolved (positive) handoff banners with Verstanden actions', () => {
    const onDismiss = vi.fn();
    const onDismissAll = vi.fn();
    const alerts: HandoffAlert[] = [
      makeHandoffAlert({ id: 'ha-noshow', status: 'no_show' }),
      makeHandoffAlert({
        id: 'ha-resolved',
        status: 'resolved',
        pupilName: 'Mia Gruber',
        className: '3B',
        resolvedAt: '2026-12-18T08:14:00.000Z',
        resolutionNote: 'Arbeitsauftrag vollständig erledigt, ruhig zurückgekehrt',
      }),
    ];

    render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        handoffAlerts={alerts}
        onDismissHandoffAlert={onDismiss}
        onDismissAllHandoffAlerts={onDismissAll}
      />,
    );

    const noShowBanner = screen.getByRole('alert');
    expect(noShowBanner).toHaveTextContent('Nicht erschienen: Lukas Berger (Klasse 3B)');
    expect(noShowBanner).toHaveTextContent(
      'Nicht in der Lernwerkstatt erschienen · bitte Verbleib prüfen',
    );

    const resolvedBanner = screen.getByRole('status');
    expect(resolvedBanner).toHaveTextContent(
      'Rückkehr aus der Lernwerkstatt: Mia Gruber (Klasse 3B)',
    );
    expect(resolvedBanner).toHaveTextContent(
      'Rückmeldung: Arbeitsauftrag vollständig erledigt, ruhig zurückgekehrt',
    );

    const dismissButtons = screen.getAllByRole('button', { name: 'Verstanden' });
    expect(dismissButtons).toHaveLength(2);
    fireEvent.click(dismissButtons[0]!);
    expect(onDismiss).toHaveBeenCalledWith('ha-noshow');

    const dismissAllBtn = screen.getByRole('button', { name: 'Alle bestätigen (2)' });
    fireEvent.click(dismissAllBtn);
    expect(onDismissAll).toHaveBeenCalledTimes(1);
  });

  it('limits visible handoff alerts to 3 and expands additional items on toggle', () => {
    const alerts: HandoffAlert[] = [
      makeHandoffAlert({ id: 'h-1', pupilName: 'Kind 1', status: 'no_show' }),
      makeHandoffAlert({ id: 'h-2', pupilName: 'Kind 2', status: 'resolved' }),
      makeHandoffAlert({ id: 'h-3', pupilName: 'Kind 3', status: 'resolved' }),
      makeHandoffAlert({ id: 'h-4', pupilName: 'Kind 4', status: 'resolved' }),
      makeHandoffAlert({ id: 'h-5', pupilName: 'Kind 5', status: 'resolved' }),
    ];

    render(
      <AppBanners
        yellowAlertError={null}
        yellowAlerts={[]}
        onRetryAlerts={vi.fn()}
        isLockedByConference={false}
        handoffAlerts={alerts}
        onDismissHandoffAlert={vi.fn()}
        onDismissAllHandoffAlerts={vi.fn()}
      />,
    );

    expect(screen.getByText(/Kind 1/)).toBeInTheDocument();
    expect(screen.getByText(/Kind 3/)).toBeInTheDocument();
    expect(screen.queryByText(/Kind 4/)).toBeNull();
    expect(screen.queryByText(/Kind 5/)).toBeNull();

    const expandBtn = screen.getByRole('button', { name: 'Weitere 2 Meldungen anzeigen' });
    fireEvent.click(expandBtn);

    expect(screen.getByText(/Kind 4/)).toBeInTheDocument();
    expect(screen.getByText(/Kind 5/)).toBeInTheDocument();

    const collapseBtn = screen.getByRole('button', { name: 'Weniger anzeigen' });
    fireEvent.click(collapseBtn);
    expect(screen.queryByText(/Kind 4/)).toBeNull();
  });
});
