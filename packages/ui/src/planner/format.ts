// Shared display and parsing helpers for the planner UI.

/** Formats a duration in seconds as a short label, such as `12 min` or `2 h 5 min`. */
export function formatDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) {
    return '0 min';
  }
  const minutes = Math.round(totalSec / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** Formats seconds as minutes with one decimal place, such as `1.5 min`. */
export function formatMinutesSaved(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  return `${(safe / 60).toFixed(1)} min`;
}

/** Formats a `YYYY-MM-DD` day as a short weekday and date, such as `Fri, Dec 11`. */
export function formatDayLabel(dateIso: string): string {
  const date = new Date(`${dateIso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return dateIso;
  }
  return date.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC'
  });
}

/** Returns `count` with a singular or plural noun, such as `1 reel` or `2 reels`. */
export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

/**
 * Reads a whole number from user text.
 * Returns `null` for empty text, decimals, non-numbers, or values outside `[min, max]`.
 */
export function readWholeNumber(text: string, min: number, max: number): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  return value >= min && value <= max ? value : null;
}
