// Pure UTC date helpers for YYYY-MM-DD strings.
// All math uses UTC so daylight-saving changes and the host time zone never shift a day.

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

function parseIsoDate(dateIso: string): Date {
  const match = ISO_DATE_PATTERN.exec(dateIso);
  if (!match) {
    throw new RangeError(`Invalid ISO date (expected YYYY-MM-DD): ${dateIso}`);
  }

  const date = new Date(0);
  // setUTCFullYear avoids the Date.UTC quirk that maps years 0-99 to 1900-1999.
  date.setUTCFullYear(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

  if (toDateIso(date) !== dateIso) {
    throw new RangeError(`Invalid ISO date (no such calendar day): ${dateIso}`);
  }
  return date;
}

/** Returns the UTC calendar day of `date` as `YYYY-MM-DD`. */
export function toDateIso(date: Date): string {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid Date');
  }
  const rawYear = date.getUTCFullYear();
  if (rawYear < 0 || rawYear > 9999) {
    throw new RangeError(`Year out of supported ISO range (0000-9999): ${rawYear}`);
  }
  const year = String(rawYear).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Adds whole days to a `YYYY-MM-DD` string. Negative values move backwards. */
export function addDaysIso(dateIso: string, days: number): string {
  const date = parseIsoDate(dateIso);
  date.setUTCDate(date.getUTCDate() + Math.trunc(days));
  return toDateIso(date);
}

/** Returns `toIso - fromIso` in whole days. */
export function diffDaysIso(fromIso: string, toIso: string): number {
  const elapsedMs = parseIsoDate(toIso).getTime() - parseIsoDate(fromIso).getTime();
  return Math.round(elapsedMs / MS_PER_DAY);
}
