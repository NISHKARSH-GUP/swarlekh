// Every line Swarlekh speaks in the demo must be pre-recorded, so the demo always sounds like Sarvam, key or not.
// If this fails, the demo wording changed: run `npm run audio:demo` (needs a key) and commit the new clips.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { collectDemoSpeech, STUDENT_LINES } from '../../web/src/demo/demo';
import { speechChunks, chunkLang, clipKey } from '../../web/src/speech/tts';
import { SAMPLE_PAPER } from '../../shared/sample-paper';

const load = (p: string): Record<string, string> => JSON.parse(readFileSync(p, 'utf8'));

describe('demo voice is fully pre-recorded', () => {
  it('covers every spoken line, and the demo says the same thing on every run', async () => {
    const clips = { ...load('web/public/audio/phrases/manifest.json'), ...load('web/public/audio/demo/manifest.json') };
    const a = await collectDemoSpeech(SAMPLE_PAPER);
    const b = await collectDemoSpeech(SAMPLE_PAPER);
    expect(a).toEqual(b); // deterministic (fixed clock)
    const missing = a.filter(({ text, lang }) => !clips[clipKey(text, lang)] && !speechChunks(text).every((c) => clips[clipKey(c, chunkLang(c, lang))]));
    expect(missing).toEqual([]);
  }, 60000);
  it("covers every student line in the student's voice", () => {
    const student = load('web/public/audio/demo-student/manifest.json');
    expect(STUDENT_LINES.filter((t) => !student[t])).toEqual([]);
  });
});
