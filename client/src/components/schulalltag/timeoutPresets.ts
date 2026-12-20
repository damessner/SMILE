import type { User } from '../../types';

export const TIMEOUT_ASSIGNMENT_PRESETS = [
  'Arbeitsblatt fertigstellen',
  'Buchseiten bearbeiten',
  'Übungsaufgaben im Heft',
  'Reflexionsbogen ausfüllen',
] as const;

export const TIMEOUT_RESOLUTION_PRESETS = [
  'Arbeitsauftrag ruhig erledigt',
  'Gespräch geführt',
  'Aufgabe teilweise erledigt',
] as const;

export const COOLDOWN_RESOLUTION_PRESETS = [
  'Cool-Down beendet',
  'Gespräch geführt',
  'Arbeitsauftrag ruhig erledigt',
] as const;

/**
 * Inserts or appends a quick-select assignment template into the existing draft text.
 */
export function appendAssignmentPreset(current: string, preset: string): string {
  const trimmed = current.trim();
  if (!trimmed) return preset;
  if (trimmed.toLowerCase().includes(preset.toLowerCase())) return current;
  return `${trimmed}, ${preset}`;
}

/**
 * Matches the server permission rule on PATCH /api/timeouts/:id:
 * issuing teacher, homeroom head (KV) of that class, school leadership, and admins.
 * Always disabled in read-only viewAs mode.
 */
export function canEditTimeout(
  item: { sent_by_teacher_id?: number | null },
  user: User | null | undefined,
  isKv?: boolean,
): boolean {
  if (!user || user.viewAs === true) return false;
  if (user.role === 'admin' || user.role === 'head_teacher' || isKv === true) {
    return true;
  }
  return (
    user.teacherId != null &&
    item.sent_by_teacher_id != null &&
    item.sent_by_teacher_id === user.teacherId
  );
}
