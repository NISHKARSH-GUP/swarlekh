// Runs in Chromium, Firefox and WebKit: can this browser do what voice input needs?
// microphone stream → voice-activity model (onnxruntime wasm) → 16 kHz command tap → WAV clip; voice playback.
import { test, expect } from './fixtures';

test.describe('@browsers', () => {
  test('speech building blocks work in this browser', async ({ page, browserName }) => {
    await page.goto('/write?new');
    await page.getByRole('button', { name: /Begin/ }).waitFor();
    const r = await page.evaluate(async () => {
      const out: Record<string, unknown> = {};
      // each step gets a time limit: on a machine with no sound system the audio pipeline never starts
      const limit = <T,>(p: Promise<T>, ms = 15000) => Promise.race([p, new Promise<never>((_, j) => setTimeout(() => j(new Error('timeout')), ms))]);
      const cap = (window as unknown as { swarlekhCapture: { startDictation(): Promise<void>; stopDictation(): Promise<void>; startCommand(o?: object): Promise<void>; stopCommand(): Promise<Blob | null> } }).swarlekhCapture;
      try {
        await limit(cap.startDictation()); // getUserMedia + Silero VAD model in onnxruntime-web
        out.vad = 'ok';
        await limit(cap.stopDictation());
      } catch (e) {
        out.vad = String(e);
      }
      try {
        await limit(cap.startCommand({ preRollMs: 0 }));
        await new Promise((res) => setTimeout(res, 900));
        const clip = await limit(cap.stopCommand());
        out.command = clip ? `${clip.type} ${clip.size}` : 'null';
      } catch (e) {
        out.command = String(e);
      }
      out.audioContext16k = (() => {
        try {
          const c = new AudioContext({ sampleRate: 16000 });
          const ok = c.sampleRate;
          void c.close();
          return ok;
        } catch (e) {
          return String(e);
        }
      })();
      out.mp3 = new Audio().canPlayType('audio/mpeg');
      out.viewTransitions = CSS.supports('selector(::view-transition)');
      return out;
    });
    console.log(browserName, JSON.stringify(r));
    expect(r.audioContext16k).toBe(16000);
    expect(r.mp3).not.toBe('');
    // Playwright's WebKit has no fake microphone (getUserMedia is refused), so the microphone path is checked in
    // Chromium and Firefox here, and by hand in real Safari (docs/ACCESSIBILITY.md, Safari row).
    test.skip(browserName === 'webkit', 'no fake microphone in Playwright WebKit');
    // CI's Linux runner has no sound system, so Firefox's audio pipeline cannot start there; on a real machine it must pass
    // CI's Linux runner has no sound system; the voice-activity model must still load, and commands must fall back
    // to the plain recorder rather than hang (they did hang before; DECISIONS #36)
    expect(r.vad).toBe('ok');
    expect(String(r.command)).toMatch(/^audio\/(wav|webm|ogg|mp4)/);
  });
});

test.describe('@browsers', () => {
  test('reading speed: voice audio plays faster, with its pitch kept', async ({ page }) => {
    await page.goto('/');
    const r = await page.evaluate(async () => {
      const manifest = (await (await fetch('/audio/phrases/manifest.json')).json()) as Record<string, string>;
      const file = `/audio/phrases/${manifest['Normal speed.'] ?? Object.values(manifest)[0]}`;
      const time = (rate: number) => new Promise<number>((resolve, reject) => {
        const a = new Audio(file);
        a.muted = true; // allowed to play without a click in every browser
        a.preservesPitch = true;
        a.playbackRate = rate;
        let t0 = 0;
        a.onplaying = () => { t0 = performance.now(); };
        a.onended = () => resolve(performance.now() - t0);
        a.onerror = () => reject(new Error('audio error'));
        a.play().catch(reject);
      });
      const normal = await time(1);
      const double = await time(2);
      const probe = new Audio();
      probe.preservesPitch = true;
      probe.playbackRate = 2;
      return { normal, double, pitchKept: probe.preservesPitch, rate: probe.playbackRate };
    });
    expect(r.rate).toBe(2);
    expect(r.pitchKept).toBe(true);
    expect(r.double).toBeLessThan(r.normal * 0.75); // about half the time; generous for slow CI machines
  });
});
