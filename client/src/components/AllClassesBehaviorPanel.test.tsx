import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AllClassesBehaviorPanel } from './AllClassesBehaviorPanel';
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

describe('school-wide class selection', () => {
  it('replaces the old heading with one button per class', () => {
    renderPanel();

    expect(screen.queryByText('Schulweiter Überblick')).toBeNull();
    expect(screen.getByRole('group', { name: 'Klasse auswählen' })).toBeInTheDocument();

    const classB = screen.getByRole('button', { name: 'Klasse 4b auswählen' });
    expect(classB).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Klasse 3a auswählen' })).toBeInTheDocument();
    // The class picker must be buttons, not the old dropdown.
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('filters rows and totals to the selected class and back to everyone', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Klasse 4b auswählen' }));

    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.queryByText('Anna Muster')).toBeNull();
    expect(screen.getByText(/Klasse 4b · 1 von 1 Schüler/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Klasse 4b auswählen' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('button', { name: /^Alle/ }));

    expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    expect(screen.getByText('Bert Beispiel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Klasse 4b auswählen' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('shows an empty state when the selected class has no pupils after a search', async () => {
    const user = userEvent.setup();
    renderPanel();

    await user.click(screen.getByRole('button', { name: 'Klasse 4b auswählen' }));
    await user.type(screen.getByRole('textbox', { name: 'Schüler suchen' }), 'Anna');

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
});
