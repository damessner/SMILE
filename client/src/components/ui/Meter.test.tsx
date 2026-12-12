import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Meter } from './Meter';

describe('Meter accessibility modes', () => {
  it('renders role="progressbar" with aria-label and aria-valuetext in semantic label mode', () => {
    render(
      <Meter
        track
        value={42.6}
        label="Fortschritt"
        valueText="Schritt 2 von 5"
        className="bg-emerald-500"
      />,
    );

    const progressbar = screen.getByRole('progressbar', { name: 'Fortschritt' });
    expect(progressbar).toHaveAttribute('aria-valuemin', '0');
    expect(progressbar).toHaveAttribute('aria-valuemax', '100');
    expect(progressbar).toHaveAttribute('aria-valuenow', '43');
    expect(progressbar).toHaveAttribute('aria-valuetext', 'Schritt 2 von 5');
    expect(progressbar).not.toHaveAttribute('aria-hidden');
    expect(progressbar.parentElement).toHaveClass('meter-track');
    expect(progressbar.style.getPropertyValue('--meter-value')).toBe('42.6%');
  });

  it('supports aria-labelledby in semantic mode', () => {
    render(
      <div>
        <span id="kpi-heading">Grüne Karten Anteil</span>
        <Meter value={75} labelledBy="kpi-heading" />
      </div>,
    );

    const progressbar = screen.getByRole('progressbar', { name: 'Grüne Karten Anteil' });
    expect(progressbar).toHaveAttribute('aria-labelledby', 'kpi-heading');
    expect(progressbar).toHaveAttribute('aria-valuenow', '75');
    expect(progressbar).not.toHaveAttribute('aria-label');
  });

  it('omits progressbar semantics and sets aria-hidden="true" in decorative mode', () => {
    const { container } = render(
      <Meter decorative vertical value={60} title="Segment" className="bg-amber-400" />,
    );

    expect(screen.queryByRole('progressbar')).toBeNull();
    const fill = container.querySelector('.meter-fill');
    expect(fill).not.toBeNull();
    expect(fill).toHaveClass('meter-fill-vertical');
    expect(fill).toHaveAttribute('aria-hidden', 'true');
    expect(fill).toHaveAttribute('title', 'Segment');
    expect(fill).toBeEmptyDOMElement();
    expect(fill).not.toHaveAttribute('role');
    expect(fill).not.toHaveAttribute('aria-valuemin');
    expect(fill).not.toHaveAttribute('aria-valuemax');
    expect(fill).not.toHaveAttribute('aria-valuenow');
    expect(fill).not.toHaveAttribute('aria-valuetext');
  });

  it('enforces accessible name, decorative mode, and child-free decorative fills at compile time', () => {
    // Compile-time type checks verified by `npm run typecheck`:
    const _invalidMissingMode = (
      // @ts-expect-error Meter requires either `decorative` or `label`/`labelledBy`
      <Meter value={50} />
    );
    const _invalidDecorativeWithLabel = (
      // @ts-expect-error decorative Meter must not also accept `label`
      <Meter decorative value={50} label="Konflikt" />
    );
    const _invalidDecorativeWithChildren = (
      // @ts-expect-error decorative Meter must not wrap children inside aria-hidden="true"
      <Meter decorative value={50}>
        6
      </Meter>
    );
    expect(_invalidMissingMode).toBeDefined();
    expect(_invalidDecorativeWithLabel).toBeDefined();
    expect(_invalidDecorativeWithChildren).toBeDefined();
  });
});
