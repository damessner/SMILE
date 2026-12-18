import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AllClassesBehaviorPanel } from './AllClassesBehaviorPanel';
import { ToastProvider } from './Toast';
import type { BehaviorOverview, BehaviorOverviewPupil } from '../services/api';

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

  it('labels the top toolbar bulk button "Alle sichtbaren" while keeping per-class "Ganze Klasse" buttons', () => {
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

    expect(screen.getByRole('button', { name: 'Alle sichtbaren' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ganze Klasse 3a auswählen' })).toHaveTextContent('Ganze Klasse');
    expect(screen.getByRole('button', { name: 'Ganze Klasse 4b auswählen' })).toHaveTextContent('Ganze Klasse');
  });

  it('shows German info toasts when bulk selection exceeds the 60-pupil cap via "Alle sichtbaren" or individual toggle', async () => {
    const user = userEvent.setup();
    const manyPupils: BehaviorOverviewPupil[] = Array.from({ length: 62 }, (_, index) =>
      pupil({
        id: index + 1,
        fullName: `Schüler ${String(index + 1).padStart(2, '0')}`,
        classId: index < 31 ? 3 : 4,
        className: index < 31 ? '3a' : '4b',
        grade: index < 31 ? 3 : 4,
      }),
    );
    const largeOverview: BehaviorOverview = {
      schoolWide: true,
      classes: [
        { id: 3, name: '3a', grade: 3 },
        { id: 4, name: '4b', grade: 4 },
      ],
      pupils: manyPupils,
    };

    render(
      <ToastProvider>
        <AllClassesBehaviorPanel
          data={largeOverview}
          loading={false}
          error={null}
          onRefresh={vi.fn()}
          onAction={vi.fn()}
          onBulkAction={vi.fn()}
        />
      </ToastProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Alle sichtbaren' }));
    expect(screen.getByText('60 Schüler*innen ausgewählt')).toBeInTheDocument();
    expect(
      screen.getAllByText('Die ersten 60 Schüler*innen wurden ausgewählt (Sammel-Limit).').length,
    ).toBeGreaterThanOrEqual(1);

    // Selecting a 61st pupil shows the per-item cap toast without growing the selection.
    await user.click(screen.getByRole('checkbox', { name: 'Schüler 61 auswählen' }));
    expect(screen.getByText('60 Schüler*innen ausgewählt')).toBeInTheDocument();
    expect(
      screen.getAllByText('Maximal 60 Schüler*innen pro Sammelvergabe möglich.').length,
    ).toBeGreaterThanOrEqual(1);
  });

  it('opens the pupil profile when clicking the pupil name pill without toggling multi-select mode', async () => {
    const user = userEvent.setup();
    const onOpenProfile = vi.fn();

    render(
      <AllClassesBehaviorPanel
        data={overview}
        loading={false}
        error={null}
        onRefresh={vi.fn()}
        onAction={vi.fn()}
        onBulkAction={vi.fn()}
        onOpenProfile={onOpenProfile}
      />,
    );

    // Enable multi-select mode first, then click the pupil name button.
    await user.click(screen.getByRole('button', { name: /Mehrfachauswahl/i }));
    const annaButton = screen.getByRole('button', { name: /^Anna Muster/ });
    await user.click(annaButton);

    expect(onOpenProfile).toHaveBeenCalledTimes(1);
    expect(onOpenProfile).toHaveBeenCalledWith(11);
    expect(screen.getByRole('checkbox', { name: 'Anna Muster auswählen' })).not.toBeChecked();
  });
});
