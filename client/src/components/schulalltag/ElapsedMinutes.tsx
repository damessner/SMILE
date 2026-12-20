import type React from 'react';
import { formatElapsedMinutes } from './dateHelpers';
import { useLiveClock } from './useLiveClock';

export interface ElapsedMinutesProps {
  sentAt: string;
}

/** Leaf component that ticks its own live clock so parent views do not re-render. */
export const ElapsedMinutes: React.FC<ElapsedMinutesProps> = ({ sentAt }) => {
  const nowMs = useLiveClock(true);
  return <>{formatElapsedMinutes(sentAt, nowMs)}</>;
};
