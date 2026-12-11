// Engine behaviour without a browser: mock recognition, silent speech, nothing persisted.
import { describe, it, expect } from 'vitest';
import { Engine, type CaptureLike } from '../../web/src/engine/engine';
import { MockStt, type SttProvider } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { SAMPLE_PAPER } from '../../shared/sample-paper';
import { sentenceText } from '../../shared/document';
import { verifyAudit } from '../../shared/audit';

function make(opts: { now?: () => number; capture?: CaptureLike } = {}) {
  const e = new Engine({
    paper: SAMPLE_PAPER,
    session: { id: 't', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
    stt: new MockStt(),
    tts: new SilentTts(0),
    capture: opts.capture ?? null,
    sync: new ServerSync(false),
    ephemeral: true,
    now: opts.now,
  });
  return e;
}
const texts = (e: Engine) => e.answer.sentences.map(sentenceText);
const said = (e: Engine) => e.captions[e.captions.length - 1]?.text;

describe('engine', () => {
  it("command pre-roll never includes Swarlekh's own voice", async () => {
    const asked: number[] = [];
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async (o) => void asked.push(o?.preRollMs ?? -1), stopCommand: async () => null,
    };
    const e = new Engine({
      paper: SAMPLE_PAPER,
      session: { id: 'p', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
      stt: new MockStt(['Help.']), tts: new SilentTts(20), capture, sync: new ServerSync(false), ephemeral: true,
    });
    const speaking = e.say('A long reply that is still being spoken.');
    await new Promise((r) => setTimeout(r, 30));
    await e.commandDown(); // pressed while Swarlekh speaks
    expect(asked[0]).toBe(0);
    await e.commandUp();
    await speaking;
    await new Promise((r) => setTimeout(r, 300));
    await e.commandDown(); // pressed after 300 ms of quiet
    expect(asked[1]).toBeGreaterThan(250);
    expect(asked[1]).toBeLessThan(5000);
    await e.commandUp();
  });

  it('undo history stays small on a long paper and restores exactly, naming another question', async () => {
    const paper = {
      ...SAMPLE_PAPER,
      questions: Array.from({ length: 10 }, (_, i) => ({ id: `q${i + 1}`, number: i + 1, text: `Question ${i + 1}`, marks: 10, wordLimit: 400 })),
    };
    const e = new Engine({
      paper,
      session: { id: 'long', paperId: paper.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
      stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true,
    });
    const sentence = 'The mitochondria release energy by breaking down glucose in a series of steps. ';
    for (let q = 0; q < 10; q++) {
      e.session.currentQuestion = q;
      for (let k = 0; k < 12; k++) await e.dictateText(sentence.repeat(3)); // about 400 words per answer, 120 steps
    }
    const size = JSON.stringify(e.history.toJSON()).length;
    expect(size).toBeLessThan(1_500_000); // a whole-paper copy per step would be about 10 times this
    e.session.currentQuestion = 0;
    await e.runCommandText('undo'); // last change was in question 10
    expect(e.captions[e.captions.length - 1].text).toBe('Undid dictation in question 10.');
    expect(e.session.answers.q10.sentences.length).toBe(33);
    expect(e.session.answers.q1.sentences.length).toBe(36); // untouched
    await e.runCommandText('redo');
    expect(e.session.answers.q10.sentences.length).toBe(36);
  });

  it('replace with several matches asks which sentence, then applies to the one named', async () => {
    const e = make();
    await e.dictateText('The cell wall is rigid. A cell membrane is thin.');
    await e.runCommandText('Replace cell with plant cell.');
    expect(said(e)).toContain('appears 2 times, in sentences 1, 2');
    expect(texts(e)).toEqual(['The cell wall is rigid.', 'A cell membrane is thin.']);
    await e.runCommandText('Sentence two.');
    expect(texts(e)).toEqual(['The cell wall is rigid.', 'A plant cell membrane is thin.']);
    expect(said(e)).toContain('It now reads: A plant cell membrane is thin.');
  });

  it('unmatched input changes nothing and says what was heard', async () => {
    const e = make();
    await e.dictateText('One. Two.');
    await e.runCommandText('banana sentence');
    expect(texts(e)).toEqual(['One.', 'Two.']);
    expect(said(e)).toBe('I heard "banana sentence". I did not change anything. Say help for the list of commands.');
  });

  it('scratch removes only the current question\'s last piece; undo and redo restore exactly', async () => {
    const e = make();
    await e.dictateText('First piece.');
    await e.dictateText('Second piece.');
    await e.runCommandText('next question');
    await e.dictateText('Other question.');
    await e.runCommandText('previous question');
    await e.runCommandText('scratch that');
    expect(texts(e)).toEqual(['First piece.']);
    await e.runCommandText('undo');
    expect(texts(e)).toEqual(['First piece.', 'Second piece.']);
    await e.runCommandText('put it back');
    expect(texts(e)).toEqual(['First piece.']);
  });

  it('Hindi session: commands are sent as Hindi with Hindi key terms, and Hindi commands edit the answer', async () => {
    const seen: { language: string; keyterms: string[] }[] = [];
    const mock = new MockStt(['वाक्य 1 हटाओ।']);
    const stt: SttProvider = { name: 'mock', transcribe: async (_b, req) => (seen.push(req), mock.transcribe()) };
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async () => {}, stopCommand: async () => new Blob(['x']),
    };
    const e = new Engine({
      paper: SAMPLE_PAPER,
      session: { id: 'hi', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false, language: 'hi-IN' },
      stt, tts: new SilentTts(0), capture, sync: new ServerSync(false), ephemeral: true,
    });
    await e.dictateText('पौधा धूप में बढ़ता है। पत्तियां हरी होती हैं।');
    await e.commandDown();
    await e.commandUp();
    expect(seen[0].language).toBe('hi-IN');
    expect(seen[0].keyterms).toContain('वाक्य');
    expect(texts(e)).toEqual(['पत्तियां हरी होती हैं।']);
    await e.runCommandText('वापस करो।');
    expect(texts(e).length).toBe(2);
    await e.runCommandText('पत्तियां की जगह पत्ते लिखो।');
    expect(texts(e)[1]).toBe('पत्ते हरी होती हैं।');
    await e.runCommandText('मदद।');
    expect(said(e)).toMatch(/^आप ये बोल सकते हैं/);
  });

  it('English session still sends commands as English', async () => {
    const seen: string[] = [];
    const mock = new MockStt(['Help.']);
    const stt: SttProvider = { name: 'mock', transcribe: async (_b, req) => (seen.push(req.language), mock.transcribe()) };
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async () => {}, stopCommand: async () => new Blob(['x']),
    };
    const e = new Engine({
      paper: SAMPLE_PAPER,
      session: { id: 'en', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false },
      stt, tts: new SilentTts(0), capture, sync: new ServerSync(false), ephemeral: true,
    });
    await e.commandDown();
    await e.commandUp();
    expect(seen).toEqual(['en-IN']);
  });

  it('submit speaks a summary and waits for confirm', async () => {
    const e = make();
    await e.dictateText('An answer.');
    await e.runCommandText('submit');
    expect(said(e)).toContain('You answered 1 of 3 questions');
    expect(e.session.submitted).toBe(false);
    await e.runCommandText('word count'); // anything else cancels the pending submit
    await e.runCommandText('confirm');
    expect(e.session.submitted).toBe(false);
    await e.runCommandText('submit');
    await e.runCommandText('confirm');
    expect(e.session.submitted).toBe(true);
  });

  it('keeps an answer record: one entry per change, a submit entry on confirm, verifiable', async () => {
    const e = make();
    await e.dictateText('An answer.');
    await e.runCommandText('word count'); // no change, no entry
    await e.runCommandText('delete sentence 1');
    await e.runCommandText('undo');
    await e.runCommandText('submit');
    await e.runCommandText('confirm');
    expect(e.session.audit!.map((x) => x.kind)).toEqual(['piece', 'edit', 'command', 'submit']);
    expect(verifyAudit(SAMPLE_PAPER, e.session)).toMatchObject({ ok: true, changes: 3 });
  });

  it('timer announces at half time, 10, 5 and 1 minute, and waits for a gap in speech while listening', async () => {
    let t = 0;
    let userSpeaking = false;
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async () => {}, stopCommand: async () => null, userSpeaking: () => userSpeaking,
    };
    const e = make({ now: () => t, capture });
    e.session.startedAt = 1000; // 30 + 10 extra = 40 minutes
    const tick = async () => {
      (e as unknown as { tick(): void }).tick();
      await new Promise((r) => setTimeout(r, 5)); // let the announcement finish speaking
    };
    const at = (min: number) => (t = 1000 + (40 - min) * 60000);
    at(21); await tick(); expect(e.session.announced).toEqual([]);
    at(20); await tick(); expect(said(e)).toBe('Half the time is left.');
    at(10); await tick(); expect(said(e)).toBe('10 minutes left.');
    e.listening = true;
    userSpeaking = true;
    at(5); await tick(); expect(e.session.announced).not.toContain('5'); // student mid-sentence: hold it
    userSpeaking = false;
    t += 3000; await tick(); expect(said(e)).toBe('5 minutes left.');
    at(1); await tick(); expect(said(e)).toBe('1 minute left.');
    expect(e.session.announced).toEqual(['half', '10', '5', '1']);
    e.dispose();
  });
});
