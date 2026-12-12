export const RETROACTIVE_TIMEOUT_DAYS = 7;

export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function earliestRetroactiveDateKey(): string {
  const date = new Date();
  date.setDate(date.getDate() - (RETROACTIVE_TIMEOUT_DAYS - 1));
  return localDateKey(date);
}

export function formatElapsedMinutes(isoDate: string): string {
  const parsed = Date.parse(isoDate);
  if (!Number.isFinite(parsed)) return 'aktiv';
  const mins = Math.max(1, Math.round((Date.now() - parsed) / 60000));
  return `${mins} min`;
}
