import { describe, it, expect } from 'vitest';
import { nextRate, SPEECH_RATES, type TtsProvider } from '../../web/src/speech/tts';
import { Engine } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { ServerSync } from '../../web/src/engine/persist';
import { SAMPLE_PAPER } from '../../shared/sample-paper';

describe('reading speed', () => {
  it('steps through the rates and stops at the ends', () => {
    expect(nextRate(1, 1)).toBe(1.25);
    expect(nextRate(1, -1)).toBe(0.75);
    expect(nextRate(3, 1)).toBe(3);
    expect(nextRate(0.75, -1)).toBe(0.75);
    expect(nextRate(1.6, 1)).toBe(2); // an odd saved value snaps to the next step up
    expect(SPEECH_RATES[SPEECH_RATES.length - 1]).toBe(3);
  });

  it('the engine speaks every reply at the chosen speed, keeps it in the session, and says the limits', async () => {
    const paces: number[] = [];
    const tts: TtsProvider = { name: 'silent', speak: async (_t, _l, pace) => void paces.push(pace), stop: () => {} };
    const e = new Engine({
      paper: SAMPLE_PAPER,
      session: { id: 'sp', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
      stt: new MockStt(), tts, capture: null, sync: new ServerSync(false), ephemeral: true,
    });
    await e.runCommandText('faster');
    expect(e.session.speechRate).toBe(1.25);
    expect(paces.at(-1)).toBe(1.25); // the confirmation itself is at the new speed
    expect(e.captions.at(-1)!.text).toBe('Speed 1.25 times.');
    for (let i = 0; i < 10; i++) await e.runCommandText('faster');
    expect(e.captions.at(-1)!.text).toBe('This is the fastest speed, 3 times.');
    await e.runCommandText('read my answer');
    expect(paces.at(-1)).toBe(3);
    await e.runCommandText('normal speed');
    expect(e.rate).toBe(1);
    expect(e.captions.at(-1)!.text).toBe('Normal speed.');
    await e.runCommandText('slower');
    await e.runCommandText('slower');
    expect(e.captions.at(-1)!.text).toBe('This is the slowest speed, 0.75 times.');
    expect(e.session.log.filter((l) => l.type === 'command').map((l) => l.detail)).toContain('speech_slower');
  });
});
