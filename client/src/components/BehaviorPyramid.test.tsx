import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BehaviorPyramid } from './BehaviorPyramid';
import type { BehaviorStage, PupilStageResult } from '../types';

const sampleStages: BehaviorStage[] = [
  {
    level: 2,
    title: 'Vorbildliche Mitarbeit',
    type: 'green',
    description: 'Zwei positive Rückmeldungen',
    thresholdLabel: '2 Grün',
    defaultGrade: 'Sehr gut',
  },
  {
    level: 1,
    title: 'Positiver Beitrag',
    type: 'green',
    description: 'Eine positive Rückmeldung',
    thresholdLabel: '1 Grün',
    defaultGrade: 'Gut',
  },
  {
    level: 0,
    title: 'Regulärer Schulalltag (Neutrale Basis)',
    type: 'neutral',
    description: 'Zuverlässiges Regelverhalten',
    thresholdLabel: 'Regulärer Status',
    defaultGrade: 'Gut',
  },
  {
    level: -1,
    title: 'Erste Ermahnung',
    type: 'red',
    description: 'Erste gelbe Karte',
    thresholdLabel: '1 Gelb',
    defaultGrade: 'Gut',
  },
  {
    level: -2,
    title: 'Mitteilungsheft',
    type: 'red',
    description: 'Wiederholte Regelverstöße',
    thresholdLabel: '2 Gelb',
    defaultGrade: 'Zufriedenstellend',
  },
];

const sampleCalculation: PupilStageResult = {
  currentStage: 2,
  positiveStage: 2,
  consequenceStage: 0,
  stageInfo: sampleStages[0]!,
  behaviorGrade: 'Sehr gut',
  stats: {
    greenCount: 2,
    yellowCount: 0,
    redCount: 0,
    timeoutCount: 0,
  },
};

describe('BehaviorPyramid accessibility', () => {
  it('renders the grade scale as a semantic list with aria-current, non-color active badge, and score ranges', () => {
    render(
      <BehaviorPyramid
        stages={sampleStages}
        calculation={sampleCalculation}
        selectedStageLevel={2}
      />,
    );

    const scaleList = screen.getByRole('list', { name: 'Verhaltensnoten-Skala' });
    const items = within(scaleList).getAllByRole('listitem');
    expect(items).toHaveLength(4);

    // Active bracket ("Sehr gut") exposes aria-current="true" and visible non-color "Aktiv" badge
    expect(items[0]).toHaveAttribute('aria-current', 'true');
    expect(within(items[0]!).getByText('Aktiv')).toBeInTheDocument();
    expect(within(items[0]!).getByText('+2 bis +10')).toBeInTheDocument();

    // Inactive brackets omit aria-current and "Aktiv", while still exposing readable score ranges
    expect(items[1]).not.toHaveAttribute('aria-current');
    expect(within(items[1]!).queryByText('Aktiv')).toBeNull();
    expect(within(items[1]!).getByText('+1 bis -1')).toBeInTheDocument();

    expect(items[2]).not.toHaveAttribute('aria-current');
    expect(within(items[2]!).getByText('-2 bis -4')).toBeInTheDocument();

    expect(items[3]).not.toHaveAttribute('aria-current');
    expect(within(items[3]!).getByText('-5 bis -10')).toBeInTheDocument();

    // Decorative icons inside the scale list are hidden from assistive technology
    const svgs = scaleList.querySelectorAll('svg');
    expect(svgs.length).toBeGreaterThanOrEqual(4);
    for (const svg of svgs) {
      expect(svg).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('sets type="button" and accurate aria-pressed on all green, neutral, and red stage buttons', async () => {
    const user = userEvent.setup();
    const onSelectStage = vi.fn();

    render(
      <BehaviorPyramid
        stages={sampleStages}
        calculation={sampleCalculation}
        selectedStageLevel={0}
        onSelectStage={onSelectStage}
      />,
    );

    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(sampleStages.length);

    for (const button of buttons) {
      expect(button).toHaveAttribute('type', 'button');
      expect(button).toHaveAttribute('aria-pressed');
    }

    const neutralBtn = screen.getByRole('button', { name: /Regulärer Schulalltag/i });
    const greenBtn = screen.getByRole('button', { name: /Vorbildliche Mitarbeit/i });
    const redBtn = screen.getByRole('button', { name: /Mitteilungsheft/i });

    expect(neutralBtn).toHaveAttribute('aria-pressed', 'true');
    expect(greenBtn).toHaveAttribute('aria-pressed', 'false');
    expect(redBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(redBtn);
    expect(onSelectStage).toHaveBeenCalledWith(expect.objectContaining({ level: -2 }));
  });
});
