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
  items: [
    { key: `item_${i * 3 + 1}` },
    { key: `item_${i * 3 + 2}` },
    { key: `item_${i * 3 + 3}` },
  ],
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
    const noteInput = screen.getByLabelText(/Optionale Gesprächsnotiz/i);
    expect(printBtn).toHaveFocus();

    await user.tab();
    expect(closeBtn).toHaveFocus();

    // Shift+Tab from first control wraps to last control inside the dialog, and Tab wraps back.
    printBtn.focus();
    await user.tab({ shift: true });
    expect(noteInput).toHaveFocus();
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
    expect(baseElement.querySelector('.flex-1.overflow-y-auto.print\\:overflow-visible')).not.toBeNull();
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

describe('KelPdfModal holistic batch mode, subject scope, behavior & section controls', () => {
  it('supports batch class export with pupil checklist, Select All / None, page counts, and per-pupil page breaks', async () => {
    const user = userEvent.setup();
    const anna: PupilWithData = {
      ...pupil(1, 'Anna Gruber', [evaluation('D')]),
      finalRank: 'Meister',
    };
    const lukas: PupilWithData = {
      ...pupil(2, 'Lukas Moser', [evaluation('D')]),
      finalRank: 'Geselle',
    };

    const { baseElement } = render(
      <KelPdfModal
        pupils={[anna, lukas]}
        className="3b"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        isKv
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 2, name: /KEL-Berichte · Klasse 3b \(2 Schüler\)/i }),
    ).toBeInTheDocument();

    const printBtn = screen.getByRole('button', { name: /Drucken \/ PDF \(2 Seiten\)/i });
    expect(printBtn).toBeEnabled();

    const sheets = baseElement.querySelectorAll('[data-kel-pupil-sheet]');
    expect(sheets).toHaveLength(2);
    expect(sheets[0]?.className).toContain('print-class-page');
    expect(sheets[1]?.className).toContain('print-class-page');

    // Deselect one pupil
    await user.click(screen.getByLabelText(/Lukas Moser/i));
    expect(screen.getByRole('button', { name: /Drucken \/ PDF \(1 Seite\)/i })).toBeEnabled();
    expect(baseElement.querySelectorAll('[data-kel-pupil-sheet]')).toHaveLength(1);

    // Clear all pupils
    await user.click(screen.getByRole('button', { name: 'Keine' }));
    expect(screen.getByRole('button', { name: /Drucken \/ PDF \(0 Seiten\)/i })).toBeDisabled();
    expect(screen.getByText(/Keine Schüler ausgewählt/i)).toBeInTheDocument();

    // Select all again
    await user.click(screen.getByRole('button', { name: 'Alle auswählen' }));
    expect(screen.getByRole('button', { name: /Drucken \/ PDF \(2 Seiten\)/i })).toBeEnabled();
    expect(baseElement.querySelectorAll('[data-kel-pupil-sheet]')).toHaveLength(2);
  });

  it('defaults subject scope to Alle Fächer for KV and Meine Fächer for non-KV teachers', async () => {
    const user = userEvent.setup();
    const anna = pupil(1, 'Anna Gruber', [evaluation('D'), evaluation('M'), evaluation('BUB')]);

    const { rerender } = render(
      <KelPdfModal
        pupil={anna}
        className="3b"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        isKv={false}
        onClose={vi.fn()}
      />,
    );

    // Non-KV defaults to "Meine Fächer" (only Deutsch)
    expect(screen.getByRole('button', { name: 'Meine Fächer' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Deutsch \(D\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/Mathematik \(M\)/i)).not.toBeInTheDocument();

    // Switching to "Alle Fächer" reveals Mathematik and Biologie und Umweltbildung
    await user.click(screen.getByRole('button', { name: 'Alle Fächer' }));
    expect(screen.getByText(/Mathematik \(M\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Biologie und Umweltbildung \(BUB\)/i)).toBeInTheDocument();

    // KV mounts with "Alle Fächer" active by default
    rerender(
      <KelPdfModal
        key="kv-instance"
        pupil={anna}
        className="3b"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        isKv
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Alle Fächer' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/Biologie und Umweltbildung \(BUB\)/i)).toBeInTheDocument();
  });

  it('displays confirmed finalRank, behavior card counts, recent card notes, and both comment & nextStep', () => {
    const anna: PupilWithData = {
      ...pupil(1, 'Anna Gruber', [
        {
          ...evaluation('D'),
          comment: 'Arbeitet sehr engagiert in Gruppen.',
          nextStep: 'Wöchentliche Checkliste zur Rechtschreibkontrolle.',
        },
        {
          ...evaluation('M'),
          // Simulates server-blanked foreign teacher comment
          comment: null,
          nextStep: null,
        },
      ]),
      finalRank: 'Meister',
      greenCardCount: 6,
      yellowCardCount: 1,
      redCardCount: 0,
      cards: [
        {
          id: 'c-1',
          pupilId: 1,
          classId: CLASS_ID,
          teacherId: 1,
          cardType: 'green',
          tagLabel: 'Hilfsbereitschaft',
          note: 'Hat Mitschülerin beim Projekt geholfen.',
          createdAt: '2026-12-10T09:00:00Z',
        },
        {
          id: 'c-revoked',
          pupilId: 1,
          classId: CLASS_ID,
          teacherId: 1,
          cardType: 'red',
          note: 'Widerrufene Karte darf nicht erscheinen.',
          createdAt: '2026-12-11T09:00:00Z',
          revokedAt: '2026-12-11T10:00:00Z',
        },
      ],
    };

    render(
      <KelPdfModal
        pupil={anna}
        className="3b"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN, MATHS]}
        isKv
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('Offizieller Rang: Meister')).toBeInTheDocument();
    expect(screen.getByText('6 Grün')).toBeInTheDocument();
    expect(screen.getByText('1 Gelb')).toBeInTheDocument();
    expect(screen.getByText('0 Rot')).toBeInTheDocument();
    expect(
      screen.getByText(/Hilfsbereitschaft — Hat Mitschülerin beim Projekt geholfen\./i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Widerrufene Karte/i)).not.toBeInTheDocument();

    // Both comment and nextStep render simultaneously for Deutsch
    expect(screen.getByText('Beobachtungskommentar')).toBeInTheDocument();
    expect(screen.getByText('Arbeitet sehr engagiert in Gruppen.')).toBeInTheDocument();
    expect(screen.getByText('Vereinbarter Nächster Schritt')).toBeInTheDocument();
    expect(
      screen.getByText('Wöchentliche Checkliste zur Rechtschreibkontrolle.'),
    ).toBeInTheDocument();

    // Blanked foreign comment in Mathematik falls back cleanly without leaking anything
    expect(screen.getByText('Noch keine Eintragung.')).toBeInTheDocument();
  });

  it('toggles visible sections off and renders session-only conversation notes with print hygiene', async () => {
    const user = userEvent.setup();
    const anna: PupilWithData = {
      ...pupil(1, 'Anna Gruber', [
        {
          ...evaluation('D'),
          comment: 'Gute Mitarbeit.',
          nextStep: 'Mehr laut vorlesen.',
        },
      ]),
      finalRank: 'Meister',
      greenCardCount: 3,
      yellowCardCount: 0,
      redCardCount: 0,
    };

    const { baseElement } = render(
      <KelPdfModal
        pupil={anna}
        className="3b"
        criteria={ONE_ITEM_CRITERIA}
        subjects={[GERMAN]}
        onClose={vi.fn()}
      />,
    );

    // Sidebar is hidden in print; signature footer avoids page splits
    const sidebar = baseElement.querySelector('aside');
    expect(sidebar?.className).toContain('print:hidden');
    const signatures = baseElement.querySelector('[data-kel-section="signatures"]');
    expect(signatures?.className).toContain('print-avoid-break');

    // Toggle each section off and verify removal from DOM
    await user.click(screen.getByLabelText('Bestätigter SMILE-Rang'));
    expect(baseElement.querySelector('[data-kel-section="finalRank"]')).toBeNull();

    await user.click(screen.getByLabelText('Verhaltenskarten-Übersicht'));
    expect(baseElement.querySelector('[data-kel-section="behavior"]')).toBeNull();

    await user.click(screen.getByLabelText('6 Beobachtungskriterien'));
    expect(baseElement.querySelector('[data-kel-section="criteria"]')).toBeNull();

    await user.click(screen.getByLabelText('Kommentar & Nächster Schritt'));
    expect(baseElement.querySelector('[data-kel-section="comments"]')).toBeNull();

    await user.click(screen.getByLabelText('Unterschriftenzeilen'));
    expect(baseElement.querySelector('[data-kel-section="signatures"]')).toBeNull();

    // Type session-only conversation note and verify it appears in preview
    const noteBox = screen.getByLabelText(/Optionale Gesprächsnotiz/i);
    await user.type(noteBox, 'Eltern wünschen Rückmeldung im Jänner.');
    const notePreview = baseElement.querySelector('[data-kel-section="session-note"]');
    expect(notePreview).toHaveTextContent('Eltern wünschen Rückmeldung im Jänner.');
  });
});
