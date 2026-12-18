export type TimeoutStatus = 'active' | 'resolved' | 'no_show';
export type TimeoutStatusTone = 'warning' | 'positive' | 'critical';

export interface TimeoutStatusPresentation {
  status: TimeoutStatus;
  label: string;
  tone: TimeoutStatusTone;
  showResolution: boolean;
  actorPrefix: string | null;
  textClass: string;
  badgeClass: string;
  feedbackTextClass: string;
  feedbackBoxClass: string;
}

const PRESENTATIONS: Record<TimeoutStatus, TimeoutStatusPresentation> = {
  active: {
    status: 'active',
    label: 'Aktiv',
    tone: 'warning',
    showResolution: false,
    actorPrefix: null,
    textClass: 'text-caution',
    badgeClass: 'bg-caution/15 border border-caution/35 text-caution',
    feedbackTextClass: 'text-caution',
    feedbackBoxClass: 'bg-caution/10 border border-caution/25',
  },
  resolved: {
    status: 'resolved',
    label: 'Erledigt',
    tone: 'positive',
    showResolution: true,
    actorPrefix: 'Erledigt von',
    textClass: 'text-positive',
    badgeClass: 'bg-positive/10 border border-positive/30 text-positive',
    feedbackTextClass: 'text-positive',
    feedbackBoxClass: 'bg-positive/10 border border-positive/20',
  },
  no_show: {
    status: 'no_show',
    label: 'Nicht erschienen',
    tone: 'critical',
    showResolution: true,
    actorPrefix: 'Erfasst von',
    textClass: 'text-critical-soft',
    badgeClass: 'bg-critical/10 border border-critical/30 text-critical-soft',
    feedbackTextClass: 'text-critical-soft',
    feedbackBoxClass: 'bg-critical/10 border border-critical/30',
  },
};

/**
 * Returns the canonical German label, semantic tone, resolution visibility,
 * and design-system classes for a Lernwerkstatt timeout status.
 */
export function getTimeoutStatusPresentation(
  status: string | null | undefined,
): TimeoutStatusPresentation {
  if (status === 'resolved') return PRESENTATIONS.resolved;
  if (status === 'no_show') return PRESENTATIONS.no_show;
  return PRESENTATIONS.active;
}
