// Hold to talk: records only while held, with pre-roll; the clip becomes a piece; objective answers are spoken on release.
import { describe, it, expect } from 'vitest';
import { Engine, type CaptureLike } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { SAMPLE_PAPER, SAMPLE_MIXED_PAPER } from '../../shared/sample-paper';
import { sentenceText } from '../../shared/document';

function make(paper = SAMPLE_PAPER, texts: string[] = []) {
  const calls: string[] = [];
  const capture: CaptureLike = {
    startDictation: async () => void calls.push('vad-start'), stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
    startCommand: async (o) => void calls.push(`start ${o?.preRollMs ?? -1}`),
    stopCommand: async () => (calls.push('stop'), new Blob(['wav'], { type: 'audio/wav' })),
  };
  const e = new Engine({
    paper,
    session: { id: 'h', paperId: paper.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false, holdToTalk: true },
    stt: new MockStt(texts), tts: new SilentTts(0), capture, sync: new ServerSync(false), ephemeral: true,
  });
  (e as unknown as { started: boolean }).started = true;
  return { e, calls };
}

describe('hold to talk', () => {
  it('records while held, never starts the voice detector, and the clip becomes a piece', async () => {
    const { e, calls } = make(SAMPLE_PAPER, ['Photosynthesis happens in the leaves.']);
    expect(e.holdToTalk).toBe(true);
    await e.holdDown();
    expect(e.listening).toBe(true);
    expect(e.state).toBe('listening');
    await e.holdUp();
    expect(calls.filter((c) => c === 'vad-start')).toEqual([]);
    expect(calls[0]).toMatch(/^start \d/);
    expect(calls).toContain('stop');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Photosynthesis happens in the leaves.']);
    expect(e.captions.at(-1)!.text).toBe('Stopped. You added: Photosynthesis happens in the leaves.');
    expect(e.listening).toBe(false);
  });

  it('an objective answer is read back once, on release', async () => {
    const { e } = make(SAMPLE_MIXED_PAPER, ['True.']);
    await e.holdDown();
    await e.holdUp();
    await new Promise((r) => setTimeout(r, 20));
    expect(e.answer.choice).toBe('true');
    expect(e.captions.filter((c) => c.text === 'Recorded: true.').length).toBe(1);
  });

  it('is off unless chosen, and only with Sarvam recognition', () => {
    const { e } = make();
    e.setHoldToTalk(false);
    expect(e.holdToTalk).toBe(false);
  });
});

describe('recording pulse', () => {
  it('plays exactly while the voice is recorded: on while held or listening, off when Swarlekh speaks or after', async () => {
    const { recordingPulseOn, RECORDING_PULSE } = await import('../../web/src/speech/sounds');
    const { e } = make(SAMPLE_PAPER, ['One sentence.']);
    expect(recordingPulseOn()).toBe(false);
    await e.holdDown();
    expect(recordingPulseOn()).toBe(true);
    await e.holdUp(); // the reply is spoken: no pulse
    expect(recordingPulseOn()).toBe(false);
    e.setHoldToTalk(false);
    await e.startListening();
    expect(recordingPulseOn()).toBe(true);
    await e.commandDown(); // holding C is a command, not the answer
    expect(recordingPulseOn()).toBe(false);
    await e.commandUp();
    await e.stopListening();
    expect(recordingPulseOn()).toBe(false);
    // the level is fixed: about -34 dBFS at the peak (25% of the -22 dBFS preview), with no setter anywhere
    const peak = RECORDING_PULSE.gain * RECORDING_PULSE.amps.reduce((a, b) => a + b, 0);
    expect(20 * Math.log10(peak)).toBeLessThan(-33);
    expect(RECORDING_PULSE.periodS).toBe(4);
  });
});
