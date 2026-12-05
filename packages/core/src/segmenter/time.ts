/**
 * Formats seconds as a display timestamp.
 * Under one hour: `M:SS` (minutes are not padded, e.g. `4:05`, `62:09`).
 * One hour or more: `H:MM:SS` (e.g. `1:02:03`).
 * Negative, NaN and infinite values are shown as `0:00`.
 */
export function formatTimestamp(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${secs}`;
  }
  return `${minutes}:${secs}`;
}
