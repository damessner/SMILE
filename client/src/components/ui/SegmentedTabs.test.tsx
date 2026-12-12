import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SegmentedTabs, TabPanel } from './SegmentedTabs';
import { ToggleGroup } from './ToggleGroup';

type TabKey = 'one' | 'two' | 'three';

function TabsHarness({ disableMiddle = false }: { disableMiddle?: boolean }) {
  const [active, setActive] = useState<TabKey>('one');
  return (
    <div>
      <SegmentedTabs<TabKey>
        mode="tabs"
        aria-label="Ansichten"
        value={active}
        onChange={setActive}
        items={[
          { value: 'one', id: 'tab-one', controls: 'panel-one', label: 'Eins' },
          {
            value: 'two',
            id: 'tab-two',
            controls: 'panel-two',
            label: 'Zwei',
            disabled: disableMiddle,
          },
          { value: 'three', id: 'tab-three', controls: 'panel-three', label: 'Drei' },
        ]}
      />
      <div role="tabpanel" id={`panel-${active}`} aria-labelledby={`tab-${active}`}>
        Panel {active}
      </div>
    </div>
  );
}

function ToggleHarness() {
  const [mode, setMode] = useState<'a' | 'b'>('a');
  return (
    <SegmentedTabs<'a' | 'b'>
      mode="toggle"
      aria-label="Modus"
      value={mode}
      onChange={setMode}
      items={[
        { value: 'a', label: 'Modus A' },
        { value: 'b', label: 'Modus B' },
      ]}
    />
  );
}

function NullableToggleHarness() {
  const [selected, setSelected] = useState<'low' | 'high' | null>(null);
  return (
    <ToggleGroup<'low' | 'high'>
      aria-label="Bewertung"
      value={selected}
      onChange={setSelected}
      items={[
        {
          value: 'low',
          ariaLabel: 'Niedrige Stufe wählen',
          content: (
            <div>
              <strong>Niedrig</strong>
            </div>
          ),
        },
        {
          value: 'high',
          label: 'Hoch',
        },
      ]}
    />
  );
}

function PrefixedTabsHarness() {
  const [active, setActive] = useState<'alpha' | 'beta'>('alpha');
  return (
    <div>
      <SegmentedTabs<'alpha' | 'beta'>
        mode="tabs"
        variant="custom"
        idPrefix="demo"
        aria-label="Bereiche"
        value={active}
        onChange={setActive}
        items={[
          { value: 'alpha', label: 'Alpha' },
          { value: 'beta', label: 'Beta' },
        ]}
      />
      <TabPanel idPrefix="demo" value={active}>
        Inhalt {active}
      </TabPanel>
    </div>
  );
}

describe('SegmentedTabs', () => {
  describe('mode="tabs"', () => {
    it('renders tablist, tabs with aria-selected, aria-controls, roving tabIndex, and segmented classes', () => {
      render(<TabsHarness />);

      const tablist = screen.getByRole('tablist', { name: 'Ansichten' });
      expect(tablist).toHaveAttribute('aria-orientation', 'horizontal');
      expect(tablist.className).toContain('segmented');

      const tabs = screen.getAllByRole('tab');
      expect(tabs).toHaveLength(3);

      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
      expect(tabs[0]).toHaveAttribute('aria-controls', 'panel-one');
      expect(tabs[0]).toHaveAttribute('tabindex', '0');
      expect(tabs[0]!.className).toContain('segmented-item');

      expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
      expect(tabs[1]).toHaveAttribute('aria-controls', 'panel-two');
      expect(tabs[1]).toHaveAttribute('tabindex', '-1');

      expect(screen.getByRole('tabpanel')).toHaveAttribute('aria-labelledby', 'tab-one');
    });

    it('navigates tabs and moves DOM focus with ArrowRight, ArrowLeft, Home, and End', () => {
      render(<TabsHarness />);

      const tabs = screen.getAllByRole('tab');
      tabs[0]!.focus();

      // ArrowRight -> Zwei
      fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
      expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
      expect(tabs[1]).toHaveAttribute('tabindex', '0');
      expect(document.activeElement).toBe(tabs[1]);

      // End -> Drei
      fireEvent.keyDown(tabs[1]!, { key: 'End' });
      expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tabs[2]);

      // ArrowRight wraps -> Eins
      fireEvent.keyDown(tabs[2]!, { key: 'ArrowRight' });
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tabs[0]);

      // ArrowLeft wraps -> Drei
      fireEvent.keyDown(tabs[0]!, { key: 'ArrowLeft' });
      expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tabs[2]);

      // Home -> Eins
      fireEvent.keyDown(tabs[2]!, { key: 'Home' });
      expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tabs[0]);
    });

    it('skips disabled tabs during keyboard navigation', () => {
      render(<TabsHarness disableMiddle />);

      const tabs = screen.getAllByRole('tab');
      tabs[0]!.focus();

      fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' });
      expect(tabs[2]).toHaveAttribute('aria-selected', 'true');
      expect(document.activeElement).toBe(tabs[2]);
    });
  });

  describe('mode="toggle"', () => {
    it('renders role="group" with aria-pressed buttons and toggles state on click', () => {
      render(<ToggleHarness />);

      const group = screen.getByRole('group', { name: 'Modus' });
      expect(group).toBeInTheDocument();

      const btnA = screen.getByRole('button', { name: 'Modus A' });
      const btnB = screen.getByRole('button', { name: 'Modus B' });

      expect(btnA).toHaveAttribute('aria-pressed', 'true');
      expect(btnB).toHaveAttribute('aria-pressed', 'false');
      expect(btnA).not.toHaveAttribute('role');

      fireEvent.click(btnB);
      expect(btnA).toHaveAttribute('aria-pressed', 'false');
      expect(btnB).toHaveAttribute('aria-pressed', 'true');
    });

    it('supports nullable value and item-level ariaLabel and custom content', () => {
      render(<NullableToggleHarness />);

      const group = screen.getByRole('group', { name: 'Bewertung' });
      expect(group).toBeInTheDocument();

      const lowBtn = screen.getByRole('button', { name: 'Niedrige Stufe wählen' });
      const highBtn = screen.getByRole('button', { name: 'Hoch' });
      expect(lowBtn).toHaveAttribute('aria-pressed', 'false');
      expect(highBtn).toHaveAttribute('aria-pressed', 'false');

      fireEvent.click(lowBtn);
      expect(lowBtn).toHaveAttribute('aria-pressed', 'true');
      expect(highBtn).toHaveAttribute('aria-pressed', 'false');
    });
  });

  describe('idPrefix and TabPanel helper', () => {
    it('automatically pairs tab id/aria-controls with TabPanel id/aria-labelledby', () => {
      render(<PrefixedTabsHarness />);

      const alphaTab = screen.getByRole('tab', { name: 'Alpha' });
      const betaTab = screen.getByRole('tab', { name: 'Beta' });
      expect(alphaTab).toHaveAttribute('id', 'demo-tab-alpha');
      expect(alphaTab).toHaveAttribute('aria-controls', 'demo-panel-alpha');
      expect(betaTab).toHaveAttribute('id', 'demo-tab-beta');
      expect(betaTab).toHaveAttribute('aria-controls', 'demo-panel-beta');

      const panel = screen.getByRole('tabpanel');
      expect(panel).toHaveAttribute('id', 'demo-panel-alpha');
      expect(panel).toHaveAttribute('aria-labelledby', 'demo-tab-alpha');
      expect(panel).toHaveTextContent('Inhalt alpha');

      fireEvent.click(betaTab);
      const updatedPanel = screen.getByRole('tabpanel');
      expect(updatedPanel).toHaveAttribute('id', 'demo-panel-beta');
      expect(updatedPanel).toHaveAttribute('aria-labelledby', 'demo-tab-beta');
      expect(updatedPanel).toHaveTextContent('Inhalt beta');
    });
  });
});
