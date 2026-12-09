const DEFAULT_FALLBACK = 'Nicht festgelegt';

/**
 * Formats an ISO timestamp as a German (Austria) calendar date (`DD.MM.YYYY`),
 * returning a neutral fallback label when the input is null, empty, or invalid.
 */
export function formatDeAtDate(
  iso: string | null | undefined,
  fallback: string = DEFAULT_FALLBACK,
): string {
  if (!iso) return fallback;
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return fallback;
  return parsed.toLocaleDateString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

/**
 * Formats an ISO timestamp as a German (Austria) date and time (`DD.MM.YYYY, HH:MM`),
 * returning a neutral fallback label when the input is null, empty, or invalid.
 */
export function formatDeAtDateTime(
  iso: string | null | undefined,
  fallback: string = DEFAULT_FALLBACK,
): string {
  if (!iso) return fallback;
  const parsed = new Date(iso);
  if (!Number.isFinite(parsed.getTime())) return fallback;
  return parsed.toLocaleString('de-AT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
