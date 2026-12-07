export function clockTime(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total / 60) % 60;
  return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes))
    + ':' + String(total % 60).padStart(2, '0');
}

export function videoMinutes(seconds: number): string {
  const minutes = Math.ceil(Math.max(0, seconds) / 60);
  if (minutes < 60) return String(minutes) + ' min';
  return Math.floor(minutes / 60) + ' h' + (minutes % 60 ? ' ' + (minutes % 60) + ' min' : '');
}

export function videoDuration(seconds: number): string {
  const total = Math.floor(Math.max(0, seconds));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;
  if (remainder === 0) return minutes + ' min';
  return (minutes > 0 ? minutes + ' min ' : '') + remainder + ' sec';
}

export function shortDate(dateIso: string): string {
  return new Date(dateIso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
