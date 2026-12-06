export const PLAYBACK_SPEED_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const;

export function normalizePlaybackSpeed(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(2, Math.max(0.5, value));
}

/**
 * Steps a playback speed down (`-1`) or up (`1`) along `PLAYBACK_SPEED_STEPS`.
 * Off-grid values move to the nearest strictly smaller or strictly larger step.
 */
export function stepPlaybackSpeed(current: number, delta: -1 | 1): number {
  const safe = normalizePlaybackSpeed(current);
  const epsilon = 1e-6;
  if (delta < 0) {
    for (let i = PLAYBACK_SPEED_STEPS.length - 1; i >= 0; i -= 1) {
      const step = PLAYBACK_SPEED_STEPS[i]!;
      if (step < safe - epsilon) {
        return step;
      }
    }
    return PLAYBACK_SPEED_STEPS[0];
  }
  for (let i = 0; i < PLAYBACK_SPEED_STEPS.length; i += 1) {
    const step = PLAYBACK_SPEED_STEPS[i]!;
    if (step > safe + epsilon) {
      return step;
    }
  }
  return PLAYBACK_SPEED_STEPS[PLAYBACK_SPEED_STEPS.length - 1]!;
}
