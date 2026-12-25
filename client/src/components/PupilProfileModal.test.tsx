import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PupilProfileModal } from './PupilProfileModal';
import { ToastProvider } from './Toast';
import { ConfirmProvider } from './ConfirmDialog';
import type { User } from '../types';

vi.mock('../services/api', () => ({
  getPupilBehaviorProfile: vi.fn(),
  savePupilBehaviorAction: vi.fn(),
  deletePupilBehaviorAction: vi.fn(),
  updateCardNote: vi.fn(),
}));

const CURRENT_USER: User = {
  id: 'u1',
  username: 'teacher1',
  role: 'teacher',
  teacherId: 1,
};

const MOCK_PROFILE = {
  pupil: {
    id: 7,
    fullName: 'Lukas Berger',
    className: '3a',
    currentRank: 'Geselle',
  },
  calculation: {
    currentStage: 0,
    behaviorGrade: 'Gut',
    positiveCount: 1,
    negativeCount: 2,
  },
  stages: [],
  cards: [],
  timeouts: [],
  actions: [],
};

describe('PupilProfileModal error recovery', () => {
  it('renders a visible error dialog with working Erneut versuchen and Schließen buttons when loading fails', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile)
      .mockRejectedValueOnce(new Error('500 Internal Server Error'))
      .mockResolvedValueOnce(MOCK_PROFILE as any);

    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/Schülerprofil konnte nicht geladen werden/i);
    expect(dialog).not.toHaveTextContent(/500 Internal Server Error/i);

    const retryButton = screen.getByRole('button', { name: 'Erneut versuchen' });
    const closeButton = screen.getByRole('button', { name: 'Schließen' });
    expect(closeButton).toBeInTheDocument();

    await userEvent.click(retryButton);
    await screen.findByText('Lukas Berger');

    expect(api.getPupilBehaviorProfile).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('calls onClose when clicking Schließen in the error dialog', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockRejectedValueOnce(new Error('Offline'));

    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByRole('dialog');
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('renders resolution_note and resolved_by_short on resolved timeout cards', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce({
      ...MOCK_PROFILE,
      timeouts: [
        {
          id: 'ti-resolved',
          sent_at: '2026-10-10T09:00:00.000Z',
          task_assignment: 'Mathe-Arbeitsblatt Seite 42',
          kind: 'timeout',
          status: 'resolved',
          resolved_at: '2026-10-10T09:45:00.000Z',
          resolution_note: 'Arbeitsblatt bis Aufgabe 5 sauber gelöst.',
          sent_by_short: 'HUB',
          resolved_by_short: 'MUE',
        },
        {
          id: 'ti-active',
          sent_at: '2026-10-11T10:00:00.000Z',
          task_assignment: 'Kurze Auszeit',
          kind: 'cooldown',
          status: 'active',
          resolved_at: null,
          resolution_note: null,
          sent_by_short: 'HUB',
          resolved_by_short: null,
        },
      ],
    } as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await userEvent.click(
      await screen.findByRole('tab', { name: /Karten- & Vorfallshistorie/i }),
    );
    expect(await screen.findByText('Arbeitsblatt bis Aufgabe 5 sauber gelöst.')).toBeInTheDocument();
    expect(screen.getByText(/Rückmeldung · von MUE:/)).toBeInTheDocument();
  });

  it('mounts the loaded profile dialog in a top-level print portal with full-flow white-paper print classes', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(MOCK_PROFILE as any);

    const { container } = render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');

    const portalRoot = document.querySelector('[data-print-modal-root="true"]');
    expect(portalRoot).not.toBeNull();
    expect(portalRoot?.parentElement).toBe(document.body);
    expect(container.contains(portalRoot)).toBe(false);

    const dialog = screen.getByRole('dialog', { name: /Lukas Berger/i });
    expect(portalRoot?.contains(dialog)).toBe(true);
    expect(dialog.className).toContain('print:static');
    expect(dialog.className).toContain('print:inset-auto');
    expect(dialog.className).toContain('print:max-h-none');
    expect(dialog.className).toContain('print:overflow-visible');
    expect(dialog.className).toContain('print-paper-on-print');

    const backdrop = dialog.parentElement;
    expect(backdrop?.className).toContain('print:static');
    expect(backdrop?.className).toContain('print:inset-auto');
  });
});

describe('PupilProfileModal Tab 3 history filters', () => {
  const RICH_PROFILE = {
    ...MOCK_PROFILE,
    cards: [
      {
        id: 'card-green',
        card_type: 'green',
        note: 'Tolle Mitarbeit im Labor',
        tag_id: 'tag-lob',
        tag_label: 'Hilfsbereitschaft',
        created_at: new Date(2026, 9, 10, 9, 0, 0).toISOString(),
        teacher_short: 'MK',
      },
      {
        id: 'card-red',
        card_type: 'red',
        note: 'Verweigerung in Mathematik',
        tag_id: 'tag-stoerung',
        tag_label: 'Unterrichtsstörung',
        created_at: new Date(2026, 10, 5, 11, 15, 0).toISOString(),
        teacher_short: 'SL',
      },
    ],
    timeouts: [
      {
        id: 'to-1',
        kind: 'timeout',
        sent_at: new Date(2026, 10, 5, 11, 30, 0).toISOString(),
        task_assignment: 'Mathematik Arbeitsblatt S. 12',
        status: 'resolved',
        tag_id: 'tag-stoerung',
        tag_label: 'Unterrichtsstörung',
        sent_by_short: 'MK',
      },
      {
        id: 'cd-1',
        kind: 'cooldown',
        sent_at: new Date(2026, 9, 12, 10, 0, 0).toISOString(),
        task_assignment: 'Kurze Pause am Gang',
        status: 'resolved',
        tag_id: null,
        tag_label: null,
        sent_by_short: 'SL',
      },
    ],
  };

  it('opens directly on history tab via initialTab and filters cards & timeouts by type, date, tag, and keyword with one-click reset', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(RICH_PROFILE as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal
            pupilId={7}
            currentUser={CURRENT_USER}
            initialTab="history"
            onClose={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText(/Tolle Mitarbeit im Labor/);
    expect(screen.getByText(/Verweigerung in Mathematik/)).toBeInTheDocument();
    expect(screen.getByText(/Mathematik Arbeitsblatt S\. 12/)).toBeInTheDocument();
    expect(screen.getByText(/Kurze Pause am Gang/)).toBeInTheDocument();

    // Multi-select Rot + Time-Out chips
    const typeGroup = screen.getByRole('group', { name: 'Eintragstyp filtern' });
    await userEvent.click(screen.getByRole('button', { name: 'Rot' }));
    await userEvent.click(screen.getByRole('button', { name: 'Time-Out' }));
    expect(typeGroup.querySelector('button[aria-pressed="true"]')).not.toBeNull();

    expect(screen.queryByText(/Tolle Mitarbeit im Labor/)).not.toBeInTheDocument();
    expect(screen.getByText(/Verweigerung in Mathematik/)).toBeInTheDocument();
    expect(screen.getByText(/Mathematik Arbeitsblatt S\. 12/)).toBeInTheDocument();
    expect(screen.queryByText(/Kurze Pause am Gang/)).not.toBeInTheDocument();
    // Filtered counts shown as "1 / 2"
    expect(screen.getAllByText('1 / 2')).toHaveLength(2);

    // Filter by keyword
    const keywordInput = screen.getByLabelText('Stichwort');
    await userEvent.type(keywordInput, 'Arbeitsblatt');
    expect(screen.queryByText(/Verweigerung in Mathematik/)).not.toBeInTheDocument();
    expect(screen.getByText(/Mathematik Arbeitsblatt S\. 12/)).toBeInTheDocument();

    // One-click reset restores all entries
    await userEvent.click(screen.getByRole('button', { name: /Filter zurücksetzen/i }));
    expect(screen.getByText(/Tolle Mitarbeit im Labor/)).toBeInTheDocument();
    expect(screen.getByText(/Verweigerung in Mathematik/)).toBeInTheDocument();
    expect(screen.getByText(/Kurze Pause am Gang/)).toBeInTheDocument();

    // Filter by tag
    await userEvent.selectOptions(screen.getByLabelText('Verhaltenstag'), 'tag-lob');
    expect(screen.getByText(/Tolle Mitarbeit im Labor/)).toBeInTheDocument();
    expect(screen.queryByText(/Verweigerung in Mathematik/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Mathematik Arbeitsblatt S\. 12/)).not.toBeInTheDocument();

    // Reset and filter by date range
    await userEvent.click(screen.getByRole('button', { name: /Filter zurücksetzen/i }));
    await userEvent.type(screen.getByLabelText('Von'), '2026-11-01');
    expect(screen.queryByText(/Tolle Mitarbeit im Labor/)).not.toBeInTheDocument();
    expect(screen.getByText(/Verweigerung in Mathematik/)).toBeInTheDocument();
    expect(screen.getByText(/Mathematik Arbeitsblatt S\. 12/)).toBeInTheDocument();
  });

  it('pre-applies initialHistoryFilter when opened from a drill-down row', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(RICH_PROFILE as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal
            pupilId={7}
            currentUser={CURRENT_USER}
            initialTab="history"
            initialHistoryFilter={{ types: ['red'], tagId: 'tag-stoerung' }}
            onClose={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText(/Verweigerung in Mathematik/);
    expect(screen.queryByText(/Tolle Mitarbeit im Labor/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Mathematik Arbeitsblatt S\. 12/)).not.toBeInTheDocument();
  });

  it('exposes ARIA tablist, roving tabIndex, arrow-key navigation, and linked tabpanels', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(MOCK_PROFILE as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={vi.fn()} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');

    const tablist = screen.getByRole('tablist', { name: 'Profilbereiche' });
    expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');

    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(3);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[0]).toHaveAttribute('tabindex', '0');
    expect(tabs[1]).toHaveAttribute('tabindex', '-1');

    const initialPanel = screen.getByRole('tabpanel');
    expect(initialPanel).toHaveAttribute('id', tabs[0]!.getAttribute('aria-controls'));
    expect(initialPanel).toHaveAttribute('aria-labelledby', tabs[0]!.id);

    tabs[0]!.focus();
    await userEvent.keyboard('{ArrowRight}');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('tabindex', '0');
    expect(document.activeElement).toBe(tabs[1]);

    const actionsPanel = screen.getByRole('tabpanel');
    expect(actionsPanel).toHaveAttribute('id', tabs[1]!.getAttribute('aria-controls'));
    expect(actionsPanel).toHaveAttribute('aria-labelledby', tabs[1]!.id);

    await userEvent.keyboard('{End}');
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(tabs[2]);
    expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', tabs[2]!.id);
  });

  it('keeps Tab 3 polite LiveRegion silent on mount and announces updated counts and empty states when filters change', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(RICH_PROFILE as any);

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal
            pupilId={7}
            currentUser={CURRENT_USER}
            initialTab="history"
            onClose={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText(/Tolle Mitarbeit im Labor/);

    const tabpanel = screen.getByRole('tabpanel');
    const statusRegion = tabpanel.querySelector('[role="status"]');
    expect(statusRegion).not.toBeNull();
    expect(statusRegion).toHaveAttribute('aria-atomic', 'true');
    expect(statusRegion).toHaveClass('sr-only');
    expect(statusRegion).toBeEmptyDOMElement();

    await userEvent.click(screen.getByRole('button', { name: 'Rot' }));

    await waitFor(
      () => {
        expect(statusRegion).toHaveTextContent(
          '1 Verhaltenskarte. Keine Time-Outs oder Cool-Downs für die aktuellen Filter gefunden.',
        );
      },
      { timeout: 1000 },
    );

    const keywordInput = screen.getByLabelText('Stichwort');
    await userEvent.type(keywordInput, 'unauffindbar');

    await waitFor(
      () => {
        expect(statusRegion).toHaveTextContent(
          'Keine Verhaltenskarten für die aktuellen Filter gefunden. Keine Time-Outs oder Cool-Downs für die aktuellen Filter gefunden.',
        );
      },
      { timeout: 1000 },
    );
    expect(document.activeElement).toBe(keywordInput);
    expect(tabpanel.querySelector('[role="status"]')).toBe(statusRegion);
  });

  it('focuses the Alle filter button instead of the dialog container when resetting history filters via keyboard', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(RICH_PROFILE as any);

    const user = userEvent.setup();
    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal
            pupilId={7}
            currentUser={CURRENT_USER}
            initialTab="history"
            onClose={vi.fn()}
          />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText(/Tolle Mitarbeit im Labor/);

    await user.click(screen.getByRole('button', { name: 'Rot' }));
    const resetBtn = screen.getByRole('button', { name: 'Filter zurücksetzen' });
    resetBtn.focus();
    expect(document.activeElement).toBe(resetBtn);

    await user.keyboard('{Enter}');

    const alleBtn = screen.getByRole('button', { name: 'Alle' });
    const dialog = screen.getByRole('dialog');
    expect(screen.queryByRole('button', { name: 'Filter zurücksetzen' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(alleBtn);
    expect(document.activeElement).not.toBe(dialog);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('PupilProfileModal CSV export and full-dossier print view', () => {
  const DOSSIER_PROFILE = {
    pupil: {
      id: 9,
      fullName: 'Anna Hofer',
      classId: 3,
      className: '3a',
      currentRank: 'Geselle',
    },
    stages: [
      {
        level: -1,
        title: 'Ermahnung / Verwarnung (§ 49 SchUG)',
        type: 'red',
        description: 'Mündliche Ermahnung bei wiederholter Störung.',
        thresholdLabel: '3 Gelbe Karten',
        defaultGrade: 'Zufriedenstellend',
      },
    ],
    calculation: {
      currentStage: -1,
      positiveStage: 1,
      consequenceStage: -1,
      stageInfo: {
        level: -1,
        title: 'Ermahnung / Verwarnung (§ 49 SchUG)',
        type: 'red',
        description: 'Mündliche Ermahnung bei wiederholter Störung.',
        thresholdLabel: '3 Gelbe Karten',
        defaultGrade: 'Zufriedenstellend',
      },
      behaviorGrade: 'Zufriedenstellend',
      stats: {
        greenCount: 1,
        yellowCount: 1,
        redCount: 1,
        timeoutCount: 1,
      },
    },
    cards: [
      {
        id: 'card-yellow',
        card_type: 'yellow',
        note: '=CMD() Wiederholtes Dazwischenreden im Deutschunterricht',
        tag_id: 'tag-stoerung',
        tag_label: 'Unterrichtsstörung',
        created_at: new Date(2026, 11, 10, 9, 30, 0).toISOString(),
        teacher_short: 'M.K.',
      },
      {
        id: 'card-green',
        card_type: 'green',
        note: 'Hilfsbereite Unterstützung bei der Gruppenarbeit',
        tag_id: 'tag-lob',
        tag_label: 'Hilfsbereitschaft',
        created_at: new Date(2026, 9, 14, 8, 15, 0).toISOString(),
        teacher_short: 'L.B.',
      },
    ],
    timeouts: [
      {
        id: 'to-lw',
        kind: 'timeout',
        sent_at: new Date(2026, 11, 2, 10, 0, 0).toISOString(),
        task_assignment: 'Reflexionsbogen nach Konflikt in der Pause',
        status: 'resolved',
        resolution_note: 'Konstruktiv reflektiert',
        tag_id: 'tag-stoerung',
        tag_label: 'Unterrichtsstörung',
        sent_by_short: 'S.W.',
        resolved_by_short: 'M.K.',
      },
    ],
    actions: [
      {
        id: 'act-1',
        pupil_id: 9,
        stage_level: -1,
        stage_title: 'Elterngespräch',
        status: 'completed',
        action_date: new Date(2026, 11, 4, 14, 0, 0).toISOString(),
        teacher_id: 1,
        teacher_short: 'M.K.',
        notes: 'Gemeinsame Vereinbarung zur Unterrichtsruhe getroffen.',
        created_at: new Date(2026, 11, 4, 14, 0, 0).toISOString(),
      },
    ],
  };

  it('downloads a UTF-8 BOM semicolon CSV with escaped formulas and respects active Tab 3 filters', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(DOSSIER_PROFILE as any);

    const capturedBlobs: Blob[] = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLMock = vi.fn((blob: Blob | MediaSource) => {
      capturedBlobs.push(blob as Blob);
      return 'blob:mock-csv';
    });
    const revokeObjectURLMock = vi.fn();
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    try {
      render(
        <ToastProvider>
          <ConfirmProvider>
            <PupilProfileModal
              pupilId={9}
              currentUser={CURRENT_USER}
              initialTab="history"
              initialHistoryFilter={{ types: ['yellow'], startDate: '2026-12-01', endDate: '2026-12-12' }}
              onClose={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Hofer');

      // Filter scope notice is visible
      expect(screen.getByText(/Aktive Historienfilter/i)).toBeInTheDocument();
      expect(screen.getByText(/1 von 3/i)).toBeInTheDocument();

      await userEvent.click(screen.getByRole('button', { name: 'CSV exportieren' }));

      expect(createObjectURLMock).toHaveBeenCalledTimes(1);
      expect(anchorClickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-csv');

      const blob = capturedBlobs[0]!;
      expect(blob.type).toContain('text/csv');
      const bytes = await new Promise<Uint8Array>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(blob);
      });
      // Verify UTF-8 BOM (EF BB BF) for German Excel compatibility
      expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const rawText = new TextDecoder('utf-8').decode(bytes);

      expect(rawText).toContain('"\'=CMD() Wiederholtes Dazwischenreden im Deutschunterricht"');
      expect(rawText).toContain('"Stufe -1 · Elterngespräch"');
      expect(rawText).toContain('Gefiltert (Typ: Gelb · 01.12.2026 – 12.12.2026)');
      // Filtered-out entries must not appear in CSV
      expect(rawText).not.toContain('Hilfsbereite Unterstützung');
      expect(rawText).not.toContain('Reflexionsbogen nach Konflikt');
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      anchorClickSpy.mockRestore();
    }
  });

  it('opens PupilDossierPrintModal with all three sections regardless of activeTab, hides interactive controls, and prints cleanly', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(DOSSIER_PROFILE as any);
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    try {
      render(
        <ToastProvider>
          <ConfirmProvider>
            <PupilProfileModal
              pupilId={9}
              currentUser={CURRENT_USER}
              initialTab="pyramid"
              initialHistoryFilter={{ startDate: '2026-12-01', endDate: '2026-12-12' }}
              onClose={vi.fn()}
            />
          </ConfirmProvider>
        </ToastProvider>,
      );

      await screen.findByText('Anna Hofer');

      // Open print dossier while on Tab 1 (pyramid)
      await userEvent.click(screen.getByRole('button', { name: 'Drucken / PDF' }));

      const printDialog = await screen.findByRole('dialog', {
        name: /Gesamt-Dossier Druckansicht · Anna Hofer \(Klasse 3a\)/i,
      });

      // All 4 stacked dossier sections are present
      expect(printDialog).toHaveTextContent('SMILE · Pädagogisches Verhaltensdossier');
      expect(printDialog).toHaveTextContent('Verhaltensnote: Zufriedenstellend');
      expect(printDialog).toHaveTextContent('Aktive Filter: 01.12.2026 – 12.12.2026');
      expect(printDialog).toHaveTextContent('1. Stufenpyramide & Übersicht');
      expect(printDialog).toHaveTextContent('Stufe -1 · Ermahnung / Verwarnung (§ 49 SchUG)');
      expect(printDialog).toHaveTextContent('2. Dokumentierte Maßnahmen (1)');
      expect(printDialog).toHaveTextContent('Elterngespräch');
      expect(printDialog).toHaveTextContent('Gemeinsame Vereinbarung zur Unterrichtsruhe getroffen.');
      expect(printDialog).toHaveTextContent('3. Karten- & Vorfallshistorie (2 von 3 Einträgen)');
      expect(printDialog).toHaveTextContent('Wiederholtes Dazwischenreden im Deutschunterricht');
      expect(printDialog).toHaveTextContent('Reflexionsbogen nach Konflikt in der Pause');
      // Filtered-out October green card is omitted
      expect(printDialog).not.toHaveTextContent('Hilfsbereite Unterstützung');

      // No interactive editing, delete buttons, or filter inputs inside the printable dossier content
      const printableContent = printDialog.querySelector('#printable-pupil-dossier');
      expect(printableContent).not.toBeNull();
      expect(printableContent?.querySelectorAll('input, select, textarea, button')).toHaveLength(0);

      // Only the print dossier modal is print-isolated while open
      const printRoots = document.querySelectorAll('[data-print-modal-root="true"]');
      expect(printRoots).toHaveLength(1);
      expect(printRoots[0]?.contains(printDialog)).toBe(true);

      // Trigger browser print
      await userEvent.click(screen.getByRole('button', { name: 'Drucken / Als PDF speichern' }));
      expect(printSpy).toHaveBeenCalledTimes(1);
    } finally {
      printSpy.mockRestore();
    }
  });
});

describe('PupilProfileModal dirty-dismiss guard', () => {
  const PROFILE_WITH_STAGE = {
    ...MOCK_PROFILE,
    stages: [
      {
        level: 0,
        title: 'Ausgangsstufe',
        type: 'neutral' as const,
        description: 'Unauffälliges Verhalten',
        thresholdLabel: 'Standard',
        defaultGrade: 'Gut',
      },
    ],
  };

  it('closes immediately when actionNotes is empty', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(PROFILE_WITH_STAGE as any);
    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('guards unsaved actionNotes on Escape and Close, retains draft on Weiter bearbeiten, and closes on Entwurf verwerfen', async () => {
    const api = await import('../services/api');
    vi.mocked(api.getPupilBehaviorProfile).mockResolvedValueOnce(PROFILE_WITH_STAGE as any);
    const onClose = vi.fn();

    render(
      <ToastProvider>
        <ConfirmProvider>
          <PupilProfileModal pupilId={7} currentUser={CURRENT_USER} onClose={onClose} />
        </ConfirmProvider>
      </ToastProvider>,
    );

    await screen.findByText('Lukas Berger');
    const textarea = screen.getByLabelText(/Maßnahme zu dieser Stufe dokumentieren:/i);
    await userEvent.type(textarea, 'Elterngespräch für Freitag vereinbart');

    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Weiter bearbeiten' }));
    expect(screen.queryByText('Ungespeicherte Notiz verwerfen?')).toBeNull();
    expect(textarea).toHaveValue('Elterngespräch für Freitag vereinbart');

    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(screen.getByText('Ungespeicherte Notiz verwerfen?')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Entwurf verwerfen' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
