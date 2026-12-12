import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { KelPdfModal } from './KelPdfModal';
import type { Evaluation, PupilWithData, RubricCriterion } from '../types';

const CLASS_ID = 3;
const GERMAN = { code: 'D', name: 'Deutsch' };
const MATHS = { code: 'M', name: 'Mathematik' };

const SIX_CRITERIA: RubricCriterion[] = Array.from({ length: 6 }, (_, i) => ({
  id: `crit_${i + 1}`,
  name: `Dimension ${i + 1}`,
  position: i + 1,
  items: [{ key: `item_${i * 3 + 1}` }, { key: `item_${i * 3 + 2}` }, { key: `item_${i * 3 + 3}` }],
}));

const ONE_ITEM_CRITERIA: RubricCriterion[] = Array.from({ length: 6 }, (_, i) => ({
  id: `crit_${i + 1}`,
  name: `Dimension ${i + 1}`,
  position: i + 1,
  items: [{ key: `item_${i + 1}` }],
}));

function evaluation(subjectCode: string, items: Evaluation['items'] = []): Evaluation {
  return {
    id: `eval-${subjectCode}`,
    roundId: 'round-1',
    pupilId: 1,
    classId: CLASS_ID,
    subjectCode,
    teacherId: 1,
    isSubmitted: true,
    items,
  };
}

function pupil(id: number, fullName: string, evaluations: Evaluation[] = []): PupilWithData {
  return {
    id,
    classId: CLASS_ID,
    fullName,
    isArchived: false,
    evaluations,
    cards: [],
    greenCardCount: 0,
    yellowCardCount: 0,
  };
}

describe('KelPdfModal subject-scoped KEL report sections', () => {
  it('renders separate sections per subject and does not merge ratings into a synthetic 18/18 Meister', () => {
    // 6 positive items in German (Lehrling)
    const dItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-d-${i}`,
      criterionId: `crit_${Math.floor(i / 3) + 1}`,
      itemKey: `item_${i + 1}`,
      rating: i < 6 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));
    // 16 positive items in Maths (Meister)
    const mItems = Array.from({ length: 18 }, (_, i) => ({
      id: `it-m-${i}`,
      criterionId: `crit_${Math.floor(i / 3) + 1}`,
      itemKey: `item_${i + 1}`,
      rating: i < 16 ? 'smile' : 'struggle',
      updatedAt: '2026-10-01T10:00:00Z',
    }));

    const anna = pupil(1, 'Anna Multi', [
      evaluation('D', dItems as any),
      evaluation('M', mItems as any),
    ]);

    render(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={SIX_CRITERIA}
        subjects={[GERMAN, MATHS]}
        onClose={vi.fn()}
      />,
    );

    // Both subject sections must appear
    expect(screen.getByText(/Deutsch \(D\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Mathematik \(M\)/i)).toBeInTheDocument();

    // D section has Lehrling, M section has Meister (also in header summary)
    expect(screen.getAllByText(/Lehrling/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/Meister/i).length).toBeGreaterThanOrEqual(1);

    // No cross-subject merged score like 18/18 or 22/18
    expect(screen.queryByText(/18 von 18/i)).toBeNull();
    expect(screen.queryByText(/22 von 18/i)).toBeNull();
  });

  it('tracks the configured rubric length in the status denominator', () => {
    // 6 configured keys, all positive in German
    const dItems = Array.from({ length: 6 }, (_, i) => ({
      id: `it-d-${i}`,
      criterionId: `crit_${i + 1}`,
      itemKey: `item_${i + 1}`,
      rating: 'smile',
      updatedAt: '2026-10-01T10:00:00Z',
    }));

    const anna = pupil(1, 'Anna Multi', [evaluation('D', dItems as any)]);

    render(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        onClose={vi.fn()}
      />,
    );

    // Status counts only real entered cells (configured length 6, not 18)
    expect(screen.getByText(/Status: 6 positiv · 6 bewertet/i)).toBeInTheDocument();
    expect(screen.queryByText(/18 bewertet/i)).toBeNull();

    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(closeBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('exposes dialog semantics, accessible close button, Tab trapping, Escape dismissal, and focus restoration', async () => {
    const user = userEvent.setup();
    const anna = pupil(1, 'Anna Multi', [evaluation('D', [])]);

    // biome-ignore lint/correctness/noComponentHookFactories: Single-use test harness component for focus-restoration lifecycle.
    function Harness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>
            KEL öffnen
          </button>
          {open && (
            <KelPdfModal
              pupil={anna}
              className="3a"
              criteria={ONE_ITEM_CRITERIA}
              subjects={[GERMAN]}
              onClose={() => setOpen(false)}
            />
          )}
        </div>
      );
    }

    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'KEL öffnen' });
    await user.click(trigger);

    const dialog = screen.getByRole('dialog', {
      name: /KEL-Gespräch \/ Entwicklungsbericht Druckansicht/i,
    });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'kel-pdf-modal-title');
    expect(dialog.parentElement?.className).toContain('print:static');

    const printBtn = screen.getByRole('button', { name: /Drucken \/ PDF/i });
    const closeBtn = screen.getByRole('button', { name: 'Schließen' });
    expect(printBtn).toHaveFocus();

    await user.tab();
    expect(closeBtn).toHaveFocus();
    await user.tab();
    expect(printBtn).toHaveFocus();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('uses the shared scrollable print shell and renders live or fallback roundName', () => {
    const anna = pupil(1, 'Anna Multi', [evaluation('D')]);

    const { baseElement, rerender } = render(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN, MATHS]}
        roundName="2. Semester 2026/27"
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText(/2\. Semester 2026\/27/)).toBeInTheDocument();
    const portalRoot = baseElement.querySelector('[data-print-modal-root="true"]');
    expect(portalRoot).not.toBeNull();
    expect(portalRoot?.parentElement).toBe(document.body);
    expect(baseElement.querySelector('.max-h-\\[92vh\\].flex.flex-col')).not.toBeNull();
    expect(
      baseElement.querySelector('.flex-1.overflow-y-auto.print\\:overflow-visible'),
    ).not.toBeNull();
    expect(baseElement.querySelector('.sticky.top-0.print\\:hidden')).not.toBeNull();

    rerender(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        roundName={null}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText(/Aktuelle Runde/)).toBeInTheDocument();
  });

  it('uses high-contrast rank badge classes for Meister, Geselle, and Lehrling inside .print-paper', () => {
    const ENGLISH = { code: 'E', name: 'Englisch' };
    const makeItems = (positiveCount: number) =>
      Array.from({ length: 18 }, (_, i) => ({
        id: `it-${positiveCount}-${i}`,
        criterionId: `crit_${Math.floor(i / 3) + 1}`,
        itemKey: `item_${i + 1}`,
        rating: i < positiveCount ? 'smile' : 'struggle',
        updatedAt: '2026-10-01T10:00:00Z',
      }));

    const anna = pupil(1, 'Anna Kontrast', [
      evaluation('M', makeItems(16) as any), // Meister
      evaluation('E', makeItems(12) as any), // Geselle
      evaluation('D', makeItems(4) as any), // Lehrling
    ]);

    render(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={SIX_CRITERIA}
        subjects={[MATHS, ENGLISH, GERMAN]}
        onClose={vi.fn()}
      />,
    );

    const meisterBadge = screen.getByText('Meister');
    expect(meisterBadge.className).toContain('bg-amber-100');
    expect(meisterBadge.className).toContain('text-amber-950');
    expect(meisterBadge.className).not.toContain('text-on-accent');

    const geselleBadge = screen.getByText('Geselle');
    expect(geselleBadge.className).toContain('bg-blue-100');
    expect(geselleBadge.className).toContain('text-blue-900');
    expect(geselleBadge.className).not.toContain('text-on-surface');

    const lehrlingBadge = screen.getByText('Lehrling');
    expect(lehrlingBadge.className).toContain('bg-rose-100');
    expect(lehrlingBadge.className).toContain('text-rose-900');
    expect(lehrlingBadge.className).not.toContain('text-on-surface');
  });

  it('renders a sequential h2 -> h3 -> h4 -> h5 heading outline with no h1 inside the modal', () => {
    const anna = pupil(1, 'Anna Multi', [evaluation('D', [])]);

    render(
      <KelPdfModal
        pupil={anna}
        className="3a"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /KEL-Gespräch \/ Entwicklungsbericht Druckansicht/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'SMILE Entwicklungsübersicht' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'Anna Multi' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 4, name: 'Deutsch (D)' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 5, name: /Beobachtungskriterien Deutsch/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 5,
        name: /Vereinbarte Entwicklungsziele & Nächste Schritte \(D\)/i,
      }),
    ).toBeInTheDocument();
  });
});
