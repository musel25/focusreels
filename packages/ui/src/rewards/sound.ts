export type ChimeKind = 'reel' | 'set' | 'daily-goal';

interface Tone {
  frequencyHz: number;
  startSec: number;
  durationSec: number;
}

/** Short tones per chime. Frequencies are in hertz. */
const CHIME_TONES: Record<ChimeKind, Tone[]> = {
  // One bright note for each completed reel.
  reel: [{ frequencyHz: 1046.5, startSec: 0, durationSec: 0.18 }],
  // Two rising notes for a finished set.
  set: [
    { frequencyHz: 783.99, startSec: 0, durationSec: 0.14 },
    { frequencyHz: 1046.5, startSec: 0.12, durationSec: 0.22 }
  ],
  // Three rising notes for the daily goal.
  'daily-goal': [
    { frequencyHz: 659.25, startSec: 0, durationSec: 0.14 },
    { frequencyHz: 783.99, startSec: 0.12, durationSec: 0.14 },
    { frequencyHz: 1046.5, startSec: 0.24, durationSec: 0.34 }
  ]
};

const PEAK_GAIN = 0.12;
const SILENT_GAIN = 0.0001;
const ATTACK_SEC = 0.01;

type AudioContextConstructor = new () => AudioContext;

interface CachedContext {
  Constructor: AudioContextConstructor;
  context: AudioContext;
}

let cachedContext: CachedContext | null = null;

function resolveAudioContext(): AudioContextConstructor | null {
  const scope = globalThis as typeof globalThis & {
    webkitAudioContext?: AudioContextConstructor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** Reuses one context per constructor. Browsers limit how many contexts a page may open. */
function getContext(): AudioContext | null {
  const Constructor = resolveAudioContext();
  if (!Constructor) {
    return null;
  }
  if (cachedContext?.Constructor === Constructor && cachedContext.context.state !== 'closed') {
    return cachedContext.context;
  }
  const context = new Constructor();
  cachedContext = { Constructor, context };
  return context;
}

function scheduleTones(context: AudioContext, tones: Tone[]): void {
  const now = context.currentTime;
  for (const tone of tones) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = now + tone.startSec;
    const end = start + tone.durationSec;

    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(tone.frequencyHz, start);
    gain.gain.setValueAtTime(SILENT_GAIN, start);
    gain.gain.exponentialRampToValueAtTime(PEAK_GAIN, start + ATTACK_SEC);
    gain.gain.exponentialRampToValueAtTime(SILENT_GAIN, end);

    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  }
}

/**
 * Plays a short synthesized chime. Does nothing when `enabled` is false or when
 * Web Audio is unavailable. Never throws.
 */
export function playChime(kind: ChimeKind, enabled: boolean): void {
  if (!enabled) {
    return;
  }
  try {
    const context = getContext();
    const tones = CHIME_TONES[kind];
    if (!context || !tones) {
      return;
    }
    if (context.state === 'suspended') {
      void context.resume().then(
        () => {
          try {
            scheduleTones(context, tones);
          } catch {
            // Ignore playback scheduling errors after resume.
          }
        },
        () => undefined
      );
      return;
    }
    scheduleTones(context, tones);
  } catch {
    // Sound is optional. Blocked or unsupported playback must not break the app.
  }
}
