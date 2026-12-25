import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AllClassesBehaviorPanel } from './AllClassesBehaviorPanel';
import * as api from '../services/api';
import type { BehaviorOverview, BehaviorOverviewPupil } from '../services/api';

vi.mock('../services/api', () => ({
  getWebUntisAbsences: vi.fn().mockResolvedValue({ absences: [] }),
}));

function pupil(overrides: Partial<BehaviorOverviewPupil> = {}): BehaviorOverviewPupil {
  return {
    id: 11,
    fullName: 'Anna Muster',
    classId: 3,
    className: '3a',
    grade: 3,
    rank: null,
    stage: null,
    counts: { green: 0, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
    activeIncident: null,
    canRecord: true,
    ...overrides,
  };
}

const overview: BehaviorOverview = {
  schoolWide: true,
  classes: [
    { id: 3, name: '3a', grade: 3 },
    { id: 4, name: '4b', grade: 4 },
  ],
  pupils: [
    pupil({ id: 11, fullName: 'Anna Muster', counts: { green: 2, yellow: 0, red: 0, timeout: 0, cooldown: 0 } }),
    pupil({ id: 22, fullName: 'Bert Beispiel', classId: 4, className: '4b', grade: 4 }),
  ],
};

function renderPanel(data: BehaviorOverview | null = overview) {
  return render(
    <AllClassesBehaviorPanel
      data={data}
      loading={false}
      error={null}
      onRefresh={vi.fn()}
      onAction={vi.fn()}
    />,
  );
}

describe('school-wide behaviour overview', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getWebUntisAbsences).mockResolvedValue({ absences: [] });
  });

  it('omits any duplicate class switcher and keeps the school-wide summary, search, and grouped pupils', () => {
    renderPanel();

    expect(screen.queryByText('Schulweiter Überblick')).toBeNull();
    expect(screen.queryByRole('group', { name: 'Klasse auswählen' })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Schüler suchen' })).toBeInTheDocument();
    expect(screen.getAllByText(/2 von 2 Schüler\*innen · 2 Klassen/).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
  });

  it('filters visible pupil rows by search query and shows an empty state when nothing matches', async () => {
    const user = userEvent.setup();
    renderPanel();

    const searchInput = screen.getByRole('textbox', { name: 'Schüler suchen' });
    await user.type(searchInput, 'Bert');

    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Anna Muster')).toBeNull();
    expect(screen.getAllByText(/1 von 2 Schüler\*innen · 2 Klassen/).length).toBeGreaterThanOrEqual(1);

    await user.clear(searchInput);
    await user.type(searchInput, 'Unbekannt');

    expect(screen.getByText('Keine Schüler*innen gefunden.')).toBeInTheDocument();
  });

  it('supports cross-class multi-select and dispatches onBulkAction with selected pupils', async () => {
    const user = userEvent.setup();
    const onBulkAction = vi.fn();
    render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={onBulkAction}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
    await user.click(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' }));
    await user.click(screen.getByRole('checkbox', { name: 'Bert Beispiel auswählen' }));

    expect(screen.getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Gelbe Karte (2)' }));

    expect(onBulkAction).toHaveBeenCalledTimes(1);
    expect(onBulkAction).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 11, classId: 3 }),
        expect.objectContaining({ id: 22, classId: 4 }),
      ]),
      'yellow',
    );
  });

  it('ignores non-recordable pupils when selecting a whole class', async () => {
    const user = userEvent.setup();
    const onBulkAction = vi.fn();
    const restrictedOverview: BehaviorOverview = {
      ...overview,
      pupils: [
        pupil({ id: 11, fullName: 'Anna Muster', canRecord: true }),
        pupil({ id: 12, fullName: 'Clara ReadOnly', canRecord: false }),
      ],
    };

    render(
      <AllClassesBehaviorPanel
        data={restrictedOverview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={onBulkAction}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Ganze Klasse 3a auswählen' }));
    expect(screen.getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Grüne Karte (1)' }));

    expect(onBulkAction).toHaveBeenCalledWith(
      [expect.objectContaining({ id: 11 })],
      'green',
    );
  });

  it('is wrapped in React.memo and skips re-rendering when parent re-renders with identical props', async () => {
    const bulkBarModule = await import('./schulalltag/BulkCardActionBar');
    const spy = vi.spyOn(bulkBarModule, 'BulkCardActionBar');
    try {
      const onRefresh = vi.fn();
      const onAction = vi.fn();
      const onBulkAction = vi.fn();

      const { rerender } = render(
        <AllClassesBehaviorPanel
          data={overview}
          loading={false}
          error={null}
          onRefresh={onRefresh}
          onAction={onAction}
          onBulkAction={onBulkAction}
          selectionResetKey={0}
        />,
      );

      expect(spy).toHaveBeenCalled();
      spy.mockClear();

      rerender(
        <AllClassesBehaviorPanel
          data={overview}
          loading={false}
          error={null}
          onRefresh={onRefresh}
          onAction={onAction}
          onBulkAction={onBulkAction}
          selectionResetKey={0}
        />,
      );

      expect(spy).toHaveBeenCalledTimes(0);
    } finally {
      spy.mockRestore();
    }
  });

  it('renders the Time-Out button label and applies mobile bottom padding when pupils are selected', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
      />,
    );

    const timeoutButtons = screen.getAllByRole('button', {
      name: /Ins Time-Out \(Lernwerkstatt\) schicken/,
    });
    expect(timeoutButtons).toHaveLength(2);
    for (const button of timeoutButtons) {
      expect(button).toHaveTextContent('Time-Out');
    }
    expect(screen.queryByText('Timeout')).toBeNull();

    const root = container.firstElementChild as HTMLElement;
    expect(root).not.toHaveClass('pb-36');

    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
    await user.click(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' }));

    expect(root).toHaveClass('pb-36', 'md:pb-24');
  });

  it('exposes pupil-specific Label-in-Name accessible names on all five behavior buttons including Time-Out', () => {
    renderPanel();

    const expectedLabels = ['Grün', 'Gelb', 'Rot', 'Time-Out', 'Cool-Down'];
    for (const visibleLabel of expectedLabels) {
      const btn = screen.getByRole('button', {
        name: new RegExp(`^${visibleLabel} für Anna Muster`),
      });
      expect(btn).toHaveTextContent(visibleLabel);
    }
  });

  it('announces filtered statusText via a debounced polite LiveRegion and marks EmptyState with role="status" without moving focus', async () => {
    const user = userEvent.setup();
    renderPanel();

    const searchInput = screen.getByRole('textbox', { name: 'Schüler suchen' });
    searchInput.focus();
    expect(document.activeElement).toBe(searchInput);

    // Persistent sr-only polite LiveRegion is mounted from initial render.
    const srStatus = screen
      .getAllByRole('status')
      .find((el) => el.classList.contains('sr-only') && el.textContent?.includes('2 von 2'));
    expect(srStatus).toBeDefined();
    expect(srStatus).toHaveAttribute('aria-atomic', 'true');

    await user.type(searchInput, 'Unbekannt');
    expect(document.activeElement).toBe(searchInput);

    // EmptyState announces dynamically via role="status" + aria-atomic="true".
    const emptyTitle = screen.getByText('Keine Schüler*innen gefunden.');
    const emptyStatus = emptyTitle.closest('[role="status"]');
    expect(emptyStatus).toBeInTheDocument();
    expect(emptyStatus).toHaveAttribute('aria-atomic', 'true');

    // Wait for debounced statusText LiveRegion to update.
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(srStatus).toHaveTextContent(/0 von 2 Schüler\*innen/);
    expect(document.activeElement).toBe(searchInput);
  });

  it('matches pupil fullName, className, and "Klasse <name>" case-insensitively with updated placeholder', async () => {
    const user = userEvent.setup();
    renderPanel();

    const searchInput = screen.getByPlaceholderText('Schüler oder Klasse suchen…');
    await user.type(searchInput, '3a');
    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(screen.queryByText('Bert Beispiel')).toBeNull();

    await user.clear(searchInput);
    await user.type(searchInput, 'klasse 4b');
    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Anna Muster')).toBeNull();
  });

  it('toggles interactive summary filter tiles with aria-pressed while keeping school-wide totals visible', async () => {
    const user = userEvent.setup();
    const richOverview: BehaviorOverview = {
      schoolWide: true,
      classes: [
        { id: 3, name: '3a', grade: 3 },
        { id: 4, name: '4b', grade: 4 },
      ],
      pupils: [
        pupil({
          id: 11,
          fullName: 'Anna Muster',
          counts: { green: 2, yellow: 0, red: 0, timeout: 0, cooldown: 0 },
        }),
        pupil({
          id: 22,
          fullName: 'Bert Beispiel',
          classId: 4,
          className: '4b',
          grade: 4,
          counts: { green: 0, yellow: 1, red: 1, timeout: 1, cooldown: 0 },
          activeIncident: {
            id: 't1',
            kind: 'timeout',
            taskAssignment: 'Aufgabenblatt',
            sentAt: '2026-12-17T08:00:00Z',
          },
        }),
      ],
    };

    renderPanel(richOverview);

    const timeoutTile = screen.getByRole('button', { name: /Time-Outs/i });
    const greenTile = screen.getByRole('button', { name: /Grüne Karten/i });
    expect(timeoutTile).toHaveAttribute('aria-pressed', 'false');

    await user.click(timeoutTile);
    expect(timeoutTile).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Filter aktiv')).toBeInTheDocument();
    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Anna Muster')).toBeNull();
    // School-wide totals remain visible in the summary strip.
    expect(greenTile).toHaveTextContent('2');

    // Clicking the active tile again clears the filter.
    await user.click(timeoutTile);
    expect(timeoutTile).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
  });

  it('opens pupil profile on name click outside multi-select mode and toggles selection inside multi-select mode', async () => {
    const user = userEvent.setup();
    const onOpenProfile = vi.fn();
    const onSelectClass = vi.fn();

    render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
        onOpenProfile={onOpenProfile}
        onSelectClass={onSelectClass}
      />,
    );

    // Clicking pupil name pill outside multi-select opens profile
    await user.click(screen.getByRole('button', { name: /^Anna Muster/i }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledWith(11);

    // Clicking class header calls onSelectClass
    await user.click(screen.getByRole('button', { name: /^Klasse 3a/i }));
    expect(onSelectClass).toHaveBeenCalledTimes(1);
    expect(onSelectClass).toHaveBeenCalledWith(3);

    // Inside multi-select mode, clicking pupil name pill toggles selection instead of opening profile
    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
    await user.click(screen.getByRole('button', { name: /^Anna Muster/i }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();
  });

  it('labels the top bulk button "Alle sichtbaren", skips absent pupils, and supports Abwesende einschließen', async () => {
    const user = userEvent.setup();
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
      absences: [
        {
          id: 99,
          studentId: 22,
          classId: 4,
          startDate: today,
          endDate: today,
          startTime: '0000',
          endTime: '2359',
          excused: true,
        },
      ],
    });

    const onBulkAction = vi.fn();
    render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={onBulkAction}
      />,
    );

    // Wait for school-wide absences to load and show Abwesend badge
    await waitFor(() => {
      expect(screen.getByTestId('pupil-absent-badge')).toBeInTheDocument();
    });
    expect(api.getWebUntisAbsences).toHaveBeenCalledWith(today);

    // Top toolbar button reads "Alle sichtbaren", per-class header keeps "Ganze Klasse"
    const allVisibleBtn = screen.getByRole('button', { name: 'Alle sichtbaren' });
    expect(screen.getByRole('button', { name: 'Ganze Klasse 3a auswählen' })).toHaveTextContent('Ganze Klasse');

    await user.click(allVisibleBtn);

    expect(screen.getByText('1 Schüler*in ausgewählt')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-skipped-absent-notice')).toHaveTextContent('1 abwesend übersprungen');

    await user.click(screen.getByRole('button', { name: 'Abwesende einschließen' }));
    expect(screen.getByText('2 Schüler*innen ausgewählt')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-included-absent-warning')).toHaveTextContent(
      '1 abwesende*r Schüler*in eingeschlossen',
    );
  });

  it('fails open when WebUntis absences return 409 WEBUNTIS_NOT_CONNECTED', async () => {
    vi.mocked(api.getWebUntisAbsences).mockRejectedValueOnce(
      Object.assign(new Error('WebUntis nicht verbunden'), {
        status: 409,
        code: 'WEBUNTIS_NOT_CONNECTED',
      }),
    );

    renderPanel();

    await waitFor(() => expect(api.getWebUntisAbsences).toHaveBeenCalledTimes(1));
    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(screen.queryByTestId('pupil-absent-badge')).toBeNull();
  });

  it('displays a visible warning when bulk selection exceeds the 60-pupil cap', async () => {
    const user = userEvent.setup();
    const manyPupils = Array.from({ length: 65 }, (_, index) =>
      pupil({
        id: index + 1,
        fullName: `Schüler ${index + 1}`,
        classId: index < 35 ? 3 : 4,
        className: index < 35 ? '3a' : '4b',
        grade: index < 35 ? 3 : 4,
      }),
    );

    render(
      <AllClassesBehaviorPanel
        data={{ ...overview, pupils: manyPupils }}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Alle sichtbaren' }));

    expect(screen.getByText('60 Schüler*innen ausgewählt')).toBeInTheDocument();
    expect(screen.getByTestId('bulk-selection-warning')).toHaveTextContent(/Maximal 60/);
  });

  it('reveals stage and active incident details via InfoPopover without toggling multi-select row selection', async () => {
    const user = userEvent.setup();
    const enrichedOverview: BehaviorOverview = {
      ...overview,
      pupils: [
        pupil({
          id: 11,
          fullName: 'Anna Muster',
          stage: { level: -2, title: 'Verwarnung', type: 'red', behaviorGrade: 'Wenig zufriedenstellend' },
          activeIncident: {
            id: 'inc-1',
            kind: 'timeout',
            sentAt: '2026-10-07T08:00:00.000Z',
            taskAssignment: 'Arbeitsblatt S. 12 erledigen',
          },
        }),
      ],
    };

    render(
      <AllClassesBehaviorPanel
        data={enrichedOverview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));

    const stageBtn = screen.getByRole('button', { name: /Stufe -2/ });
    expect(stageBtn).not.toHaveAttribute('title');
    await user.click(stageBtn);
    expect(
      screen.getByText('Verwarnung · Verhaltensnote: Wenig zufriedenstellend'),
    ).toBeInTheDocument();
    // Clicking the popover trigger must not select the row
    expect(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' })).not.toBeChecked();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Verwarnung · Verhaltensnote: Wenig zufriedenstellend')).toBeNull();
    expect(document.activeElement).toBe(stageBtn);

    const incidentBtn = screen.getByRole('button', { name: /Time-Out aktiv/ });
    expect(incidentBtn).not.toHaveAttribute('title');
    incidentBtn.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByText('Arbeitsblatt S. 12 erledigen')).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(screen.queryByText('Arbeitsblatt S. 12 erledigen')).toBeNull();
    expect(document.activeElement).toBe(incidentBtn);
  });

  it('reveals absence reason via InfoPopover on click and keyboard without toggling multi-select, and renders a static badge when reason is empty', async () => {
    const user = userEvent.setup();
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    vi.mocked(api.getWebUntisAbsences).mockResolvedValueOnce({
      absences: [
        {
          id: 101,
          studentId: 11,
          classId: 3,
          startDate: today,
          endDate: today,
          startTime: '0000',
          endTime: '2359',
          excused: true,
          reason: '  Arzttermin  ',
        },
        {
          id: 102,
          studentId: 22,
          classId: 4,
          startDate: today,
          endDate: today,
          startTime: '0000',
          endTime: '2359',
          excused: false,
          reason: '   ',
        },
      ],
    });

    render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
      />,
    );

    const badges = await waitFor(() => {
      const found = screen.getAllByTestId('pupil-absent-badge');
      expect(found).toHaveLength(2);
      return found;
    });

    const [reasonBadge, emptyReasonBadge] = badges;
    expect(reasonBadge.tagName).toBe('BUTTON');
    expect(reasonBadge).not.toHaveAttribute('title');
    expect(reasonBadge).toHaveAttribute('aria-expanded', 'false');

    expect(emptyReasonBadge.tagName).toBe('SPAN');
    expect(emptyReasonBadge).not.toHaveAttribute('title');

    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));

    // Click opens absence details without selecting the row
    await user.click(reasonBadge);
    expect(reasonBadge).toHaveAttribute('aria-expanded', 'true');
    const detailsText = 'WebUntis Abwesenheit · 00:00–23:59 · Entschuldigt · Arzttermin';
    expect(screen.getByText(detailsText)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' })).not.toBeChecked();

    // Escape dismisses and returns focus to trigger
    await user.keyboard('{Escape}');
    expect(screen.queryByText(detailsText)).toBeNull();
    expect(reasonBadge).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(reasonBadge);

    // Keyboard Enter opens and Escape closes without toggling row selection
    await user.keyboard('{Enter}');
    expect(screen.getByText(detailsText)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' })).not.toBeChecked();

    await user.keyboard('{Escape}');
    expect(screen.queryByText(detailsText)).toBeNull();
    expect(document.activeElement).toBe(reasonBadge);
  });

  it('exposes each class group as a level-2 heading and named region in both interactive and read-only modes', () => {
    const onSelectClass = vi.fn();
    const { rerender } = render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onSelectClass={onSelectClass}
      />,
    );

    const interactiveHeading3a = screen.getByRole('heading', { level: 2, name: /^Klasse 3a/i });
    const interactiveHeading4b = screen.getByRole('heading', { level: 2, name: /^Klasse 4b/i });
    expect(interactiveHeading3a.id).toBeTruthy();
    expect(interactiveHeading4b.id).toBeTruthy();
    expect(interactiveHeading3a.id).not.toBe(interactiveHeading4b.id);
    expect(screen.getByRole('region', { name: /^Klasse 3a/i })).toHaveAttribute(
      'aria-labelledby',
      interactiveHeading3a.id,
    );
    expect(screen.getByRole('region', { name: /^Klasse 4b/i })).toHaveAttribute(
      'aria-labelledby',
      interactiveHeading4b.id,
    );
    // Button sits inside <h2> (valid HTML5)
    expect(interactiveHeading3a.querySelector('button')).toBe(
      screen.getByRole('button', { name: /^Klasse 3a/i }),
    );

    // Read-only mode (no onSelectClass)
    rerender(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
      />,
    );

    const readonlyHeading3a = screen.getByRole('heading', { level: 2, name: 'Klasse 3a' });
    const readonlyHeading4b = screen.getByRole('heading', { level: 2, name: 'Klasse 4b' });
    expect(screen.getByRole('region', { name: 'Klasse 3a' })).toHaveAttribute(
      'aria-labelledby',
      readonlyHeading3a.id,
    );
    expect(screen.getByRole('region', { name: 'Klasse 4b' })).toHaveAttribute(
      'aria-labelledby',
      readonlyHeading4b.id,
    );
    expect(readonlyHeading3a.querySelector('button')).toBeNull();
  });
});
