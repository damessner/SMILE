import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { BehaviorTagManagerModal } from './BehaviorTagManagerModal';
import { ToastProvider } from './Toast';
import * as api from '../services/api';

vi.mock('../services/api', () => ({
  getBehaviorTags: vi.fn(),
  createBehaviorTag: vi.fn(),
  updateBehaviorTag: vi.fn(),
  reorderBehaviorTags: vi.fn(),
  archiveBehaviorTag: vi.fn(),
}));

describe('BehaviorTagManagerModal', () => {
  const initialTags = [
    { id: 't1', targetType: 'green' as const, label: 'Vorbildliches Engagement', isActive: true, sortOrder: 10 },
    { id: 't2', targetType: 'green' as const, label: 'Herausragende Mitarbeit', isActive: true, sortOrder: 20 },
    { id: 't3', targetType: 'green' as const, label: 'Alter Lob-Tag', isActive: false, sortOrder: 30 },
    { id: 't4', targetType: 'red' as const, label: 'Körperliche Gewalt', isActive: true, sortOrder: 10 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    (api.getBehaviorTags as any).mockResolvedValue({ tags: initialTags });
    (api.createBehaviorTag as any).mockResolvedValue({
      tag: { id: 't5', targetType: 'green', label: 'Teamgeist', isActive: true, sortOrder: 40 },
    });
    (api.updateBehaviorTag as any).mockResolvedValue({
      tag: { id: 't1', targetType: 'green', label: 'Sehr gutes Engagement', isActive: true, sortOrder: 10 },
    });
    (api.reorderBehaviorTags as any).mockResolvedValue({ success: true });
    (api.archiveBehaviorTag as any).mockResolvedValue({
      tag: { id: 't1', targetType: 'green', label: 'Vorbildliches Engagement', isActive: false, sortOrder: 10 },
    });
  });

  function renderModal() {
    const onClose = vi.fn();
    render(
      <ToastProvider>
        <BehaviorTagManagerModal onClose={onClose} />
      </ToastProvider>,
    );
    return { onClose };
  }

  it('loads tags, creates a new tag, reorders, and soft-archives', async () => {
    renderModal();

    expect(await screen.findByText('Vorbildliches Engagement')).toBeInTheDocument();
    expect(screen.getByText('Alter Lob-Tag')).toBeInTheDocument();

    // Create a new tag
    const input = screen.getByLabelText('Neuen Verhaltenstag anlegen');
    fireEvent.change(input, { target: { value: 'Teamgeist' } });
    fireEvent.click(screen.getByRole('button', { name: /Hinzufügen/i }));

    await waitFor(() => {
      expect(api.createBehaviorTag).toHaveBeenCalledWith({
        targetType: 'green',
        label: 'Teamgeist',
      });
    });

    // Reorder first tag down
    fireEvent.click(screen.getByRole('button', { name: 'Vorbildliches Engagement nach unten verschieben' }));
    await waitFor(() => {
      expect(api.reorderBehaviorTags).toHaveBeenCalledWith('green', ['t2', 't1']);
    });

    // Soft-archive a tag
    fireEvent.click(screen.getByRole('button', { name: 'Vorbildliches Engagement archivieren' }));
    await waitFor(() => {
      expect(api.archiveBehaviorTag).toHaveBeenCalledWith('t1');
    });

    // Reactivate an archived tag
    fireEvent.click(screen.getByRole('button', { name: /Aktivieren/i }));
    await waitFor(() => {
      expect(api.updateBehaviorTag).toHaveBeenCalledWith('t3', { isActive: true });
    });
  });

  it('switches between targetType tabs', async () => {
    renderModal();
    expect(await screen.findByText('Vorbildliches Engagement')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Rot/i }));
    expect(screen.getByText('Körperliche Gewalt')).toBeInTheDocument();
    expect(screen.queryByText('Vorbildliches Engagement')).not.toBeInTheDocument();
  });

  it('announces tag loading and empty category states inside a persistent polite LiveRegion', async () => {
    let resolveTags!: (value: { tags: typeof initialTags }) => void;
    (api.getBehaviorTags as any).mockImplementationOnce(
      () => new Promise((resolve) => { resolveTags = resolve; }),
    );

    renderModal();

    const loadingText = screen.getByText('Lade Verhaltenstags...');
    const liveRegion = loadingText.closest('[role="status"]');
    expect(liveRegion).toBeInTheDocument();
    expect(liveRegion).toHaveAttribute('aria-atomic', 'true');

    resolveTags({ tags: initialTags });
    expect(await screen.findByText('Vorbildliches Engagement')).toBeInTheDocument();

    // Switch to a category with no active tags ("Gelb") — updates the same persistent LiveRegion.
    fireEvent.click(screen.getByRole('tab', { name: /Gelb/i }));
    expect(liveRegion).toHaveTextContent('Keine aktiven Tags in dieser Kategorie.');
  });
});
