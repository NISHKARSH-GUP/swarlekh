// Three distinct earcons, synthesised (no files to load). Listening on: rising pair.
// Listening off: falling pair. Piece captured: one soft tick. While recording: a quiet pulse (below).
let ctx: AudioContext | null = null;
const ac = () => (ctx ??= new AudioContext());

function tone(freq: number, start: number, dur: number, gain = 0.12) {
  const c = ac();
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination);
  o.start(c.currentTime + start);
  o.stop(c.currentTime + start + dur + 0.02);
}

export type Earcon = 'on' | 'off' | 'piece' | 'error';
export let muted = false;
export const setMuted = (m: boolean) => (muted = m);

export function play(e: Earcon) {
  if (muted) return;
  try {
    if (ac().state === 'suspended') void ac().resume();
    if (e === 'on') { tone(523, 0, 0.12); tone(784, 0.11, 0.16); }
    if (e === 'off') { tone(784, 0, 0.12); tone(523, 0.11, 0.18); }
    if (e === 'piece') tone(1046, 0, 0.07, 0.06);
    if (e === 'error') { tone(220, 0, 0.18); tone(196, 0.16, 0.22); }
  } catch {
    /* audio not available (headless) */
  }
}

/**
 * While the student's voice is being recorded: a soft two-note pad that swells once every 4 s and never goes
 * silent, so the student knows the microphone is on without anything like a beep. Chosen by the owner
 * (11 Dec 2026). The level is fixed in code at 25% of the first preview (about -34 dBFS at its peak); nothing
 * in the app can raise it. Mixed into the owner's recorded dictation clips at this level and at 4 times it,
 * Sarvam's transcripts had the same number of errors as without it (DECISIONS #45).
 */
export const RECORDING_PULSE = {
  freqs: [130.81, 196.0, 261.63], // C3, G3, C4
  amps: [1.0, 0.7, 0.25],
  periodS: 4, // one swell every 4 s
  floor: 0.35, // between swells it falls to 35%, never silent
  gain: 0.01029, // fixed: 25% of the preview's -22 dBFS peak, divided by the pad's own peak (1.93)
} as const;

let pulse: { stop: () => void } | null = null;
let pulseWanted = false;
/** For tests: whether the recording pulse is meant to be playing. */
export const recordingPulseOn = () => pulseWanted;

export function setRecordingPulse(on: boolean) {
  if (on === pulseWanted) return;
  pulseWanted = on;
  if (!on) {
    pulse?.stop();
    pulse = null;
    return;
  }
  if (muted) return;
  try {
    const c = ac();
    if (c.state === 'suspended') void c.resume();
    const P = RECORDING_PULSE;
    const now = c.currentTime;
    const master = c.createGain(); // fixed level, with a short fade in and out
    master.gain.setValueAtTime(0, now);
    master.gain.linearRampToValueAtTime(P.gain, now + 0.6);
    const swell = c.createGain(); // floor + (1 - floor) * sin²(πt / period) = middle - depth * cos(2πt / period)
    const middle = (1 + P.floor) / 2;
    swell.gain.value = middle;
    const lfo = c.createOscillator();
    lfo.setPeriodicWave(c.createPeriodicWave(new Float32Array([0, -1]), new Float32Array([0, 0]), { disableNormalization: true }));
    lfo.frequency.value = 1 / P.periodS;
    const depth = c.createGain();
    depth.gain.value = (1 - P.floor) / 2;
    lfo.connect(depth).connect(swell.gain);
    swell.connect(master).connect(c.destination);
    const oscs = P.freqs.map((f, k) => {
      const o = c.createOscillator();
      const g = c.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.value = P.amps[k];
      o.connect(g).connect(swell);
      o.start(now);
      return o;
    });
    lfo.start(now);
    pulse = {
      stop: () => {
        const t = c.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setValueAtTime(master.gain.value, t);
        master.gain.linearRampToValueAtTime(0, t + 0.3);
        [...oscs, lfo].forEach((o) => o.stop(t + 0.35));
      },
    };
  } catch {
    /* audio not available (headless) */
  }
}
