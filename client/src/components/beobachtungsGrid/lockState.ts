import { formatDeAtDateTime } from '../../lib/dateFormat';
import type { GridSubject } from './types';

export type GridLockReason =
  | 'conference'
  | 'no_subject'
  | 'read_only'
  | 'deadline'
  | 'submitted'
  | null;

export type GridLockTone = 'danger' | 'warning' | 'info' | null;

export interface GridLockStateInput {
  canWrite: boolean;
  mySubjects: ReadonlyArray<Pick<GridSubject, 'code'>>;
  isLockedByConference: boolean;
  isPastDeadline: boolean;
  submissionDeadline: string | null;
  isSubmitted: boolean;
}

export interface GridLockState {
  writeBlocked: boolean;
  reason: GridLockReason;
  tone: GridLockTone;
  bannerMessage: string | null;
  /**
   * Whether BeobachtungsGrid should render an inline lock banner.
   * Conference locks are displayed by the top-level AppBanners bar instead,
   * so we avoid duplicating the same notice inline.
   */
  showInlineBanner: boolean;
}

/**
 * Single source of truth for whether the BeobachtungsGrid is write-locked,
 * why it is locked, and what German notice should be surfaced to the teacher.
 */
export function resolveGridLockState({
  canWrite,
  mySubjects,
  isLockedByConference,
  isPastDeadline,
  submissionDeadline,
  isSubmitted,
}: GridLockStateInput): GridLockState {
  if (isLockedByConference) {
    return {
      writeBlocked: true,
      reason: 'conference',
      tone: 'danger',
      bannerMessage:
        'Die Notenabstimmung für diese Klasse ist durch die Konferenzleitung gesperrt. Änderungen sind deaktiviert.',
      showInlineBanner: false,
    };
  }

  if (mySubjects.length === 0) {
    return {
      writeBlocked: true,
      reason: 'no_subject',
      tone: 'info',
      bannerMessage:
        'Schreibgeschützte Ansicht · Dir ist in dieser Klasse kein Bewertungsfach zugewiesen.',
      showInlineBanner: true,
    };
  }

  if (!canWrite) {
    return {
      writeBlocked: true,
      reason: 'read_only',
      tone: 'info',
      bannerMessage:
        'Schreibgeschützte Ansicht · Du hast in dieser Klasse keine Bearbeitungsberechtigung.',
      showInlineBanner: true,
    };
  }

  if (isPastDeadline) {
    const formattedDeadline = formatDeAtDateTime(submissionDeadline, '');
    const bannerMessage = formattedDeadline
      ? `Abgabefrist abgelaufen (${formattedDeadline}) · Eingaben und Einreichungen sind gesperrt.`
      : 'Keine aktive Abgabefrist hinterlegt · Eingaben und Einreichungen sind gesperrt.';
    return {
      writeBlocked: true,
      reason: 'deadline',
      tone: 'danger',
      bannerMessage,
      showInlineBanner: true,
    };
  }

  if (isSubmitted) {
    return {
      writeBlocked: true,
      reason: 'submitted',
      tone: 'warning',
      bannerMessage:
        'Bewertung eingereicht · Alle Eingaben sind gesperrt. Wähle „Wieder öffnen“, um Änderungen vorzunehmen.',
      showInlineBanner: true,
    };
  }

  return {
    writeBlocked: false,
    reason: null,
    tone: null,
    bannerMessage: null,
    showInlineBanner: false,
  };
}
