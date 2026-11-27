// Three distinct earcons, synthesised (no files to load). Listening on: rising pair.
// Listening off: falling pair. Piece captured: one soft tick.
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
