// Fixes from the pre-demo review: commands never act on the wrong text, nothing changes after submitting,
// a stuck piece never silences the student, a reconnect never doubles an answer, and hold to talk keeps
// every word when C is pressed mid-hold.
import { describe, it, expect, vi } from 'vitest';

// recoverPending reads saved audio from IndexedDB; here every piece has audio.
vi.mock('../../web/src/engine/persist', async (orig) => ({
  ...(await orig<typeof import('../../web/src/engine/persist')>()),
  getAudio: async (pieceId: string) => ({ pieceId, sessionId: 's', blob: new Blob(['x']), uploaded: true }),
}));

import { Engine, type CaptureLike } from '../../web/src/engine/engine';
import { ClipError, NetworkError, type SttProvider, type SttRequest } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { parseQuestions } from '../../shared/paper';
import { sentenceText } from '../../shared/document';
import { readMcq } from '../../shared/objective';
import { choiceProblems, choiceNote } from '../../shared/choice';
import { verifyAudit } from '../../shared/audit';
import type { Answer, Paper, SessionState } from '../../shared/types';

const paper = (lines: string[], durationMin = 30): Paper => ({
  id: 'p', title: 'Paper', language: 'en-IN', durationMin, extraTimeMin: 0, questions: parseQuestions(lines.join('\n')),
});
const WRITTEN = paper(['1. Describe a plant cell. (5 marks)', '2. Describe an animal cell. (5 marks)']);
const CHOICE = paper(['1. Define force. (2 marks)', '2. Explain why ice floats. (3 marks)', 'OR', '3. Explain why metals conduct heat. (3 marks)']);
const fresh = (p: Paper): SessionState => ({ id: 's', paperId: p.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });
const FAST = { read: 50, edit: 150, landing: 300 };

/** Recognition by kind: dictation and commands each get their own script; a function lets a test fail on purpose. */
class ScriptStt implements SttProvider {
  name = 'mock' as const;
  calls: SttRequest['kind'][] = [];
  constructor(
    private dictation: (string | (() => Promise<string>))[] = [],
    private commands: string[] = [],
    private delayMs = 0,
  ) {}
  async transcribe(_a: Blob, req: SttRequest) {
    this.calls.push(req.kind);
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    const next = req.kind === 'command' ? this.commands.shift() : this.dictation.shift();
    const text = typeof next === 'function' ? await next() : next ?? '';
    return { text, ms: 0 };
  }
}
function make(p: Paper, stt: SttProvider = new ScriptStt(), capture: CaptureLike | null = null, now?: () => number) {
  return new Engine({ paper: p, session: fresh(p), stt, tts: new SilentTts(0), capture, sync: new ServerSync(false), ephemeral: true, waits: FAST, now });
}
const texts = (e: Engine) => e.answer.sentences.map(sentenceText);
const said = (e: Engine) => e.captions.at(-1)!.text;
const blob = () => new Blob(['clip']);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

describe('a replace waiting for its sentence number', () => {
  it('is answered by "sentence 2", but any other command runs as itself', async () => {
    const e = make(WRITTEN);
    await e.dictateText('The cell wall is rigid. A cell membrane is thin.');
    await e.runCommandText('replace cell with tissue');
    expect(said(e)).toMatch(/appears 2 times/);
    await e.runCommandText('go to question 2');
    expect(e.session.currentQuestion).toBe(1); // moved, and nothing was replaced
    expect(e.session.answers[WRITTEN.questions[0].id].sentences.map(sentenceText)).toEqual(['The cell wall is rigid.', 'A cell membrane is thin.']);
  });

  it('is dropped by new dictation, so a later "read sentence 1" only reads', async () => {
    const e = make(WRITTEN);
    await e.dictateText('The cell wall is rigid. A cell membrane is thin.');
    await e.runCommandText('replace cell with tissue');
    await e.runCommandText('next question');
    await e.dictateText('Every cell has a nucleus.');
    await e.runCommandText('read sentence 1');
    expect(texts(e)).toEqual(['Every cell has a nucleus.']);
    expect(said(e)).toBe('Sentence 1. Every cell has a nucleus.');
  });

  it('still takes the number when the reply is just the sentence', async () => {
    const e = make(WRITTEN);
    await e.dictateText('The cell wall is rigid. A cell membrane is thin.');
    await e.runCommandText('replace cell with tissue');
    await e.runCommandText('Sentence 2.');
    expect(texts(e)).toEqual(['The cell wall is rigid.', 'A tissue membrane is thin.']);
  });
});

describe('commands wait for words still being written down', () => {
  it('X straight after speaking scratches that speech, not the sentence before it', async () => {
    const e = make(WRITTEN, new ScriptStt(['Oops wrong words here.'], [], 80));
    await e.dictateText('Plants need sunlight.');
    e.onPiece(blob(), 1000);
    await e.execute({ type: 'scratch' }, 'X key'); // pressed during recognition
    expect(texts(e)).toEqual(['Plants need sunlight.']);
    expect(said(e)).toBe('Scratched: Oops wrong words here.');
  });

  it('a piece that never lands does not silence commands: reading answers at once, a change says why it waits', async () => {
    const stt = new ScriptStt([() => Promise.reject(new NetworkError('offline'))], ['Time left.']);
    const e = make(WRITTEN, stt);
    e.session.startedAt = 0;
    await e.dictateText('Plants need sunlight.');
    e.onPiece(blob(), 1000);
    await e.runCommandText('time left');
    expect(said(e)).toMatch(/left|up/);
    await e.runCommandText('scratch that');
    expect(said(e)).toMatch(/still being written down, so nothing was changed/);
    expect(texts(e)).toEqual(['Plants need sunlight.']);
    await e.runCommandText('submit');
    await e.runCommandText('confirm');
    expect(e.session.submitted).toBe(false);
    expect(said(e)).toMatch(/not submitted yet/);
    e.dispose();
  });

  it('a clip recognition refuses is given up after one retry, kept, and the student is told', async () => {
    const e = make(WRITTEN, new ScriptStt([() => Promise.reject(new ClipError('400')), () => Promise.reject(new ClipError('400'))]));
    e.onPiece(blob(), 1000);
    await e.runCommandText('read my answer');
    await tick(1300);
    const piece = Object.values(e.session.pieces)[0];
    expect(piece.gaveUp).toBe(true);
    expect(e.captions.some((c) => /could not be written down/.test(c.text))).toBe(true);
    expect(e.pending).toEqual([]);
  });
});

describe('a reconnect while a piece is retrying', () => {
  it('does not transcribe it twice, so the words appear once', async () => {
    let online = false;
    const flaky = async () => {
      while (!online) {
        online = online; // keep failing until the connection returns
        throw new NetworkError('offline');
      }
      return 'Photosynthesis happens in the leaves.';
    };
    const e = make(WRITTEN, new ScriptStt([flaky, flaky, flaky, flaky]));
    e.onPiece(blob(), 1000);
    await tick(50);
    online = true;
    await e.recoverPending(); // the browser's "online" event
    await tick(2200);
    expect(texts(e)).toEqual(['Photosynthesis happens in the leaves.']);
    expect(new Set(e.session.pieceOrder).size).toBe(e.session.pieceOrder!.length);
  });
});

describe('after submitting', () => {
  it('nothing changes the answers: keys, commands, typing, buttons, choices', async () => {
    const e = make(CHOICE);
    e.session.currentQuestion = 1;
    await e.dictateText('Ice is less dense than water.');
    await e.runCommandText('submit');
    await e.runCommandText('confirm');
    expect(e.session.submitted).toBe(true);
    const before = JSON.stringify(e.session.answers);
    await e.execute({ type: 'scratch' }, 'X key');
    expect(said(e)).toBe('Your paper is submitted, so nothing can be changed now.');
    await e.runCommandText('delete sentence 1');
    await e.runCommandText('undo');
    await e.dictateText('More words.');
    await e.chooseAlternative(2, 'button');
    await e.runCommandText('submit');
    expect(said(e)).toBe('Your paper is already submitted.');
    expect(JSON.stringify(e.session.answers)).toBe(before);
    expect(e.session.choices).toBeUndefined();
    await e.runCommandText('read my answer'); // reading still works
    expect(said(e)).toMatch(/Ice is less dense/);
    expect(verifyAudit(CHOICE, e.session).ok).toBe(true);
  });
});

describe('multiple choice', () => {
  const OPTS = ['Oxygen', 'Nitrogen', 'Hydrogen', 'Helium'];
  it('refuses an answer that says what it is not', () => {
    for (const s of ['It is not oxygen.', 'Not nitrogen.', "It isn't helium.", 'Option C, I think, not hydrogen.', 'ऑक्सीजन नहीं'])
      expect(readMcq(s, OPTS)).toMatchObject({ ok: false, reason: 'negated' });
  });
  it('still accepts options whose own words are negative', () => {
    const o = ['Increases', 'Decreases', 'No change', 'None of these'];
    expect(readMcq('No change.', o)).toMatchObject({ ok: true, index: 2 });
    expect(readMcq('Option D, none of these.', o)).toMatchObject({ ok: true, index: 3 });
  });
  it('the engine records nothing and says why', async () => {
    const p = paper(['1. Which gas do plants take in? (1 mark)', 'A) Oxygen', 'B) Carbon dioxide', 'C) Nitrogen', 'D) Helium']);
    const e = make(p);
    await e.dictateText('It is not oxygen.');
    expect(e.answer.choice).toBeUndefined();
    expect(said(e)).toMatch(/says what the answer is not\. Nothing was recorded/);
  });
});

describe('small replies', () => {
  it('"blank 2" on a written question gets an answer, not silence', async () => {
    const e = make(WRITTEN);
    await e.runCommandText('blank 2');
    expect(said(e)).toBe('This is a written question. There are no blanks.');
  });

  it('"undo" straight after a choice explains instead of undoing the dictation', async () => {
    const e = make(CHOICE);
    e.session.currentQuestion = 1;
    await e.dictateText('Ice is less dense than water.');
    await e.runCommandText('mark question 2');
    await e.runCommandText('undo');
    expect(said(e)).toMatch(/Undo does not change a choice, so nothing was undone/);
    expect(texts(e)).toEqual(['Ice is less dense than water.']);
    await e.runCommandText('undo'); // the second undo is a normal undo
    expect(texts(e)).toEqual([]);
  });
});

describe('time running out', () => {
  it('is announced once, stops listening, and goes in the log', async () => {
    let t = 0;
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async () => {}, stopCommand: async () => null,
    };
    const e = make(paper(['1. Describe a cell. (5 marks)'], 1), new ScriptStt(), capture, () => t);
    e.session.startedAt = 0;
    await e.startListening();
    t = 61_000;
    (e as unknown as { tick(): void }).tick();
    await tick(20);
    expect(e.listening).toBe(false);
    expect(e.captions.some((c) => c.text.startsWith('Time is up.'))).toBe(true);
    expect(e.session.log.filter((l) => l.type === 'time-up')).toHaveLength(1);
    (e as unknown as { tick(): void }).tick();
    expect(e.session.log.filter((l) => l.type === 'time-up')).toHaveLength(1);
    e.dispose();
  });
});

describe('hold to talk', () => {
  it('C pressed while Space is held keeps the words so far, runs the command, and carries on recording', async () => {
    const started: number[] = [];
    let clip = 0;
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async (o) => void started.push(o?.preRollMs ?? -1),
      stopCommand: async () => new Blob([`clip${++clip}`]),
    };
    const stt = new ScriptStt(['Photosynthesis makes food in the leaves.', 'It needs light.'], ['New paragraph.']);
    const e = make(WRITTEN, stt, capture);
    e.started = true;
    await e.holdDown(); // Space down
    await e.commandDown(); // C down, Space still held
    expect(e.holding).toBe(false);
    await e.commandUp(); // C up: the command runs, then recording resumes
    expect(e.holding).toBe(true);
    expect(started.at(-1)).toBeLessThan(1000);
    await e.holdUp(); // Space up
    expect(texts(e)).toEqual(['Photosynthesis makes food in the leaves.', 'It needs light.']);
    expect(e.answer.sentences[1].paragraphBreak).toBe(true);
    expect(stt.calls.filter((k) => k === 'command')).toHaveLength(1);
  });

  it('announcements wait while Space is held', async () => {
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {}, pauseVad: async () => {}, resumeVad: async () => {},
      startCommand: async () => {}, stopCommand: async () => null,
    };
    const e = make(WRITTEN, new ScriptStt(), capture);
    e.started = true;
    await e.holdDown();
    await e.say('Half the time is left.');
    expect(e.speaking).toBe(false); // not spoken over the student
    await e.holdUp();
    expect(e.captions.some((c) => c.text === 'Half the time is left.')).toBe(true);
  });
});

describe('two replies in a row', () => {
  it('the first one ending does not end the second or reopen listening during it', async () => {
    const events: string[] = [];
    const capture: CaptureLike = {
      startDictation: async () => {}, stopDictation: async () => {},
      pauseVad: async () => void events.push('pause'), resumeVad: async () => void events.push('resume'),
      startCommand: async () => {}, stopCommand: async () => null,
    };
    const e = new Engine({ paper: WRITTEN, session: fresh(WRITTEN), stt: new ScriptStt(), tts: new SilentTts(60), capture, sync: new ServerSync(false), ephemeral: true });
    await e.startListening();
    const first = e.say('Speed 1.25 times.');
    await tick(10);
    const second = e.say('Speed 1.5 times.');
    await first;
    expect(e.speaking).toBe(true); // the second reply is still playing
    expect(events.filter((x) => x === 'resume')).toHaveLength(0);
    await second;
    expect(e.speaking).toBe(false);
    expect(events.filter((x) => x === 'resume')).toHaveLength(1);
  });
});

describe('choices among more than two questions', () => {
  const P = paper(['1. Topic A. (5 marks)', 'OR', '2. Topic B. (5 marks)', 'OR', '3. Topic C. (5 marks)']);
  const a = (t: string): Answer => ({ questionId: 'x', sentences: [{ id: t, parts: [{ pieceId: null, text: t }] }] }) as unknown as Answer;
  it('name only the answered ones, without "both"', () => {
    const [q1, q2, q3] = P.questions;
    const answers = { [q1.id]: a('One.'), [q3.id]: a('Three.') };
    expect(choiceProblems(P.questions, answers, undefined)).toEqual([
      'You answered both question 1 and question 3, and only one will be marked. To choose, hold C and say mark question 1 or mark question 3. If you do not choose, the examiner decides.',
    ]);
    const all = { ...answers, [q2.id]: a('Two.') };
    expect(choiceProblems(P.questions, all, undefined)[0]).toMatch(/^You answered question 1, question 2 and question 3, and only one/);
    expect(choiceNote(P.questions, answers, undefined, q2)).toBe('You have already answered question 1 and question 3, other choices. Only one of them will be marked.');
    expect(choiceNote(P.questions, answers, undefined, q1)).toBe('You have answered this and question 3. Only one will be marked. To choose, hold C and say mark question 1, or mark question 3.');
  });
});

describe('reading a paper', () => {
  it('a bare "either" in a stem does not make its parts a choice; "answer either" does', async () => {
    const { importPaper } = await import('../../shared/import');
    const page = (lines: string[]) => [['GENERAL SCIENCE', 'Time allowed : 1 hour Maximum Marks : 10', ...lines]];
    const all = importPaper(page(['1. Classify each of the following substances as either an acid or a base :', '(a) Lemon juice 1', '(b) Soap solution 1', '(c) Vinegar 1', '2. Define work. 2']));
    expect(parseQuestions(all.text).length).toBe(4);
    expect(parseQuestions(all.text).every((q) => !q.choiceGroup)).toBe(true);
    const pick = importPaper(page(['1. Answer either (a) or (b) :', '(a) Explain why ice floats. 3', '(b) Explain why metals conduct heat. 3', '2. Define work. 2']));
    const qs = parseQuestions(pick.text);
    expect(qs.length).toBe(3);
    expect(qs[0].choiceGroup).toBeDefined();
    expect(qs[0].choiceGroup).toBe(qs[1].choiceGroup);
  });

  it('typed parts with their own marks are questions, not options; parts without marks are flagged', async () => {
    const { questionWarnings } = await import('../../shared/review');
    const qs = parseQuestions(['2. Answer the following:', '(a) Define velocity. (2 marks)', '(b) Define acceleration. (2 marks)'].join('\n'));
    expect(qs.map((q) => q.kind ?? 'written')).toEqual(['written', 'written', 'written']);
    expect(qs[1].marks).toBe(2);
    const loose = parseQuestions(['2. Answer the following:', '(a) Define velocity.', '(b) Define acceleration.', '(c) State the unit of force.'].join('\n'));
    expect(loose[0].kind).toBe('mcq');
    expect(questionWarnings(loose[0]).join(' ')).toMatch(/look like parts to answer/);
  });

  it('a word limit alone is read as a word limit', () => {
    const [q] = parseQuestions('1. Write a letter to your principal asking for a library period. (120 words)');
    expect(q).toMatchObject({ text: 'Write a letter to your principal asking for a library period.', marks: 1, wordLimit: 120 });
  });

  it('a hand-typed Hindi paper: अथवा joins a choice and अंक are marks', () => {
    const qs = parseQuestions(['1. प्रकाश संश्लेषण की प्रक्रिया समझाइए। (3 अंक)', 'अथवा', '2. श्वसन की प्रक्रिया समझाइए। (3 अंक)'].join('\n'));
    expect(qs).toHaveLength(2);
    expect(qs[0]).toMatchObject({ marks: 3, text: 'प्रकाश संश्लेषण की प्रक्रिया समझाइए।' });
    expect(qs[0].choiceGroup).toBe(qs[1].choiceGroup);
  });
});

describe('the answer record names questions as the sheet does', () => {
  it('by printed label, with the number the student uses when they differ', () => {
    const p = paper(['1. Define force. (2 marks)', '2(a). Explain why ice floats. (3 marks)', 'OR', '2(b). Explain why metals conduct heat. (3 marks)']);
    const e = make(p);
    e.session.currentQuestion = 2;
    return e.dictateText('Metals have free electrons.').then(() => {
      e.session.answers[p.questions[2].id].sentences[0].parts[0].text = 'Altered.';
      expect(verifyAudit(p, e.session).problems).toEqual(['The answer to question 2(b) (said as question 3) does not match its last recorded version.']);
    });
  });
});

describe('when Sarvam rejects the server key', () => {
  it('the student is told that, not "connection lost"', async () => {
    const { keyProblem } = await import('../../web/src/engine/engine');
    expect(keyProblem('server_key_rejected')).toMatch(/rejected the speech key on this server/);
  });
});
