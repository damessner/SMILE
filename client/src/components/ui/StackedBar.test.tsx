import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StackedBar, type StackedBarSegment } from './StackedBar';

const sampleSegments: StackedBarSegment[] = [
  { key: 'green', label: 'Grün', count: 5, pct: 50, colorClass: 'bg-emerald-500' },
  { key: 'yellow', label: 'Gelb', count: 3, pct: 30, colorClass: 'bg-amber-400' },
  { key: 'red', label: 'Rot', count: 2, pct: 20, colorClass: 'bg-rose-500' },
];

describe('StackedBar', () => {
  it('exposes full segment counts and percentages via role="img" without hover', () => {
    const { container } = render(
      <StackedBar segments={sampleSegments} label="Klasse 3a" />,
    );

    const img = screen.getByRole('img', {
      name: 'Klasse 3a: Grün: 5 (50%) · Gelb: 3 (30%) · Rot: 2 (20%)',
    });
    expect(img).toBeInTheDocument();

    const fills = container.querySelectorAll('.meter-fill');
    expect(fills).toHaveLength(3);
    for (const fill of fills) {
      expect(fill).toHaveAttribute('aria-hidden', 'true');
      expect(fill).toBeEmptyDOMElement();
    }
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('renders inline percentages visually when showInlinePct is enabled while keeping decorative meters child-free', () => {
    const segments: StackedBarSegment[] = [
      { key: 'green', label: 'Grün', count: 95, pct: 95, colorClass: 'bg-emerald-500' },
      { key: 'red', label: 'Rot', count: 5, pct: 5, colorClass: 'bg-rose-500' },
    ];
    const { container } = render(
      <StackedBar
        segments={segments}
        label="Gesamtverteilung"
        showInlinePct
        inlineLabelMinPct={8}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Gesamtverteilung: Grün: 95 (95%) · Rot: 5 (5%)' }),
    ).toBeInTheDocument();
    expect(screen.getByText('95%')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByText('5%')).toBeNull();

    const fills = container.querySelectorAll('.meter-fill');
    expect(fills).toHaveLength(2);
    for (const fill of fills) {
      expect(fill).toHaveAttribute('aria-hidden', 'true');
      expect(fill).toBeEmptyDOMElement();
    }
  });

  it('exposes an accessible empty summary when there are no segments', () => {
    render(
      <StackedBar
        segments={[]}
        label="Klasse 1b"
        emptyText="Keine Karten oder Vorfälle erfasst"
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Klasse 1b: Keine Karten oder Vorfälle erfasst' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Keine Karten oder Vorfälle erfasst')).toBeInTheDocument();
  });
});
