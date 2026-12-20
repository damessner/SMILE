import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ScrollableRegion } from './ScrollableRegion';

describe('ScrollableRegion', () => {
  it('renders a keyboard-focusable region with aria-label, focus-ring, and overflow-y-auto', async () => {
    const user = userEvent.setup();
    render(
      <ScrollableRegion aria-label="Verlaufsliste" className="max-h-52 px-4">
        <p>Eintrag 1</p>
      </ScrollableRegion>,
    );

    const region = screen.getByRole('region', { name: 'Verlaufsliste' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toHaveClass('focus-ring', 'overflow-y-auto', 'max-h-52', 'px-4');

    await user.tab();
    expect(document.activeElement).toBe(region);
  });

  it('supports aria-labelledby and forwards ref to the underlying div', () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <div>
        <h2 id="protocol-heading">Protokoll</h2>
        <ScrollableRegion ref={ref} aria-labelledby="protocol-heading">
          <p>Zeile 1</p>
        </ScrollableRegion>
      </div>,
    );

    const region = screen.getByRole('region', { name: 'Protokoll' });
    expect(ref.current).toBe(region);
    expect(region).toHaveAttribute('aria-labelledby', 'protocol-heading');
    expect(region).toHaveAttribute('tabindex', '0');
  });
});
