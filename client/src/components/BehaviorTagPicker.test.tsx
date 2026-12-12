import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BehaviorTagBadge, BehaviorTagPicker } from './BehaviorTagPicker';
import type { BehaviorTag } from '../types';

const SAMPLE_TAGS: BehaviorTag[] = [
  {
    id: 't1',
    targetType: 'green',
    label: 'Vorbildliches Engagement',
    isActive: true,
    sortOrder: 10,
  },
  {
    id: 't2',
    targetType: 'green',
    label: 'Herausragende Mitarbeit',
    isActive: true,
    sortOrder: 20,
  },
  { id: 't3', targetType: 'green', label: 'Archivierter Lob-Tag', isActive: false, sortOrder: 30 },
  { id: 't4', targetType: 'yellow', label: 'Wiederholte Störung', isActive: true, sortOrder: 10 },
];

describe('BehaviorTagPicker', () => {
  it('filters active tags by targetType and toggles selection on click', () => {
    const onSelectTag = vi.fn();
    const { rerender } = render(
      <BehaviorTagPicker
        targetType="green"
        tags={SAMPLE_TAGS}
        selectedTagId={null}
        onSelectTag={onSelectTag}
      />,
    );

    expect(screen.getByText('Vorbildliches Engagement')).toBeInTheDocument();
    expect(screen.getByText('Herausragende Mitarbeit')).toBeInTheDocument();
    expect(screen.queryByText('Archivierter Lob-Tag')).not.toBeInTheDocument();
    expect(screen.queryByText('Wiederholte Störung')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Vorbildliches Engagement' }));
    expect(onSelectTag).toHaveBeenCalledWith('t1');

    // Clicking the selected chip again deselects it
    rerender(
      <BehaviorTagPicker
        targetType="green"
        tags={SAMPLE_TAGS}
        selectedTagId="t1"
        onSelectTag={onSelectTag}
      />,
    );
    const selectedBtn = screen.getByRole('button', { name: 'Vorbildliches Engagement' });
    expect(selectedBtn).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(selectedBtn);
    expect(onSelectTag).toHaveBeenLastCalledWith(null);
  });

  it('shows Verwalten action only when canManage and onManageTags are provided', () => {
    const onManageTags = vi.fn();
    const { rerender } = render(
      <BehaviorTagPicker
        targetType="green"
        tags={SAMPLE_TAGS}
        selectedTagId={null}
        onSelectTag={vi.fn()}
        canManage={false}
        onManageTags={onManageTags}
      />,
    );
    expect(screen.queryByRole('button', { name: /Verwalten/i })).not.toBeInTheDocument();

    rerender(
      <BehaviorTagPicker
        targetType="green"
        tags={SAMPLE_TAGS}
        selectedTagId={null}
        onSelectTag={vi.fn()}
        canManage
        onManageTags={onManageTags}
      />,
    );
    const manageButton = screen.getByRole('button', { name: /Verwalten/i });
    expect(manageButton).toHaveClass('min-h-6', 'min-w-6', 'py-1', 'focus-ring');
    fireEvent.click(manageButton);
    expect(onManageTags).toHaveBeenCalledTimes(1);
  });
});

describe('BehaviorTagBadge', () => {
  it('renders the tag label and returns null when empty', () => {
    const { container, rerender } = render(<BehaviorTagBadge label={null} />);
    expect(container.firstChild).toBeNull();

    rerender(<BehaviorTagBadge label="Hilfsbereitschaft" targetType="green" />);
    expect(screen.getByText('Hilfsbereitschaft')).toBeInTheDocument();
  });
});
