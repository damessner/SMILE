import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AllClassesConferenceExportModal } from './AllClassesConferenceExportModal';
import * as api from '../services/api';
import type { SchoolClass, User } from '../types';

vi.mock('../services/api', () => ({
  getConferenceSummary: vi.fn(),
  getAllClasses: vi.fn(),
}));

const CLASSES: SchoolClass[] = [
  { id: 1, name: '3a', grade: 3 } as SchoolClass,
];

const USER: User = {
  id: 'admin-1',
  username: 'slc',
  role: 'head_teacher',
  mustChangePassword: false,
};

describe('AllClassesConferenceExportModal Meter accessibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.getAllClasses).mockResolvedValue(CLASSES as never);
    vi.mocked(api.getConferenceSummary).mockResolvedValue({
      totalClassTeachers: 3,
      isAuthorized: true,
      summary: [
        {
          id: 10,
          fullName: 'Anna Muster',
          suggestedRank: 'Meister',
          finalRank: 'Meister',
          hasRedCardDemotion: false,
          isConfirmed: true,
          teacherVotes: [],
          voteStats: {
            Lehrling: 1,
            Geselle: 1,
            Meister: 2,
            pctLehrling: 25,
            pctGeselle: 25,
            pctMeister: 50,
          },
          cards: { green: [], yellow: [], red: [] },
        },
      ],
    } as never);
  });

  it('marks stacked distribution meters decorative without unnamed progressbar roles', async () => {
    const { container } = render(
      <AllClassesConferenceExportModal
        classes={CLASSES}
        currentUser={USER}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Anna Muster')).toBeInTheDocument();
    });

    expect(screen.queryByRole('progressbar')).toBeNull();
    const fills = container.querySelectorAll('.meter-fill');
    expect(fills.length).toBeGreaterThanOrEqual(4);
    for (const fill of fills) {
      expect(fill).toHaveAttribute('aria-hidden', 'true');
      expect(fill).not.toHaveAttribute('role');
    }
  });
});
