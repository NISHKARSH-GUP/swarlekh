// Fixes from the second pre-demo review: breaks and blanks wait for the last words, moving during a stop still
// reports the right answer, a quick tap of C never sticks, X acts on speech not yet cut into a piece, confirm
// turns the microphone off, dashes are read as minus where they mean minus, and the parsers keep options as
// options. Each test is one finding.
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../web/src/engine/persist', async (orig) => ({
  ...(await orig<typeof import('../../web/src/engine/persist')>()),
  getAudio: async (pieceId: string) => ({ pieceId, sessionId: 's', blob: new Blob(['x']), uploaded: true }),
}));

import { Engine, type CaptureLike } from '../../web/src/engine/engine';
import { ClipError, NetworkError, KeyNotSetError, SarvamStt, type SttProvider, type SttRequest } from '../../web/src/speech/stt';
import type { TtsProvider } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { parseQuestions } from '../../shared/paper';
import { importPaper } from '../../shared/import';
import { questionWarnings } from '../../shared/review';
import { sentenceText } from '../../shared/document';
import { splitSentences, cleanText } from '../../shared/cleanup';
import { forSpeech } from '../../shared/speech-text';
import { summarise, summaryCsv, csvValue } from '../../shared/summary';
import { describeEvent, isStale, roomSummary } from '../../shared/room';
import type { Paper, SessionState } from '../../shared/types';

const paper = (lines: string[]): Paper => ({
  id: 'p', title: 'Paper', language: 'en-IN', durationMin: 30, extraTimeMin: 0, questions: parseQuestions(lines.join('\n')),
});
const WRITTEN = paper(['1. Describe a plant cell. (5 marks)', '2. Describe an animal cell. (5 marks)']);
const MCQ = paper(['1. Which gas do plants absorb?', 'A) Oxygen', 'B) Carbon dioxide', 'C) Nitrogen', '2. Describe a cell. (5 marks)']);
const BLANKS = paper(['1. The ____ is the powerhouse of the cell, and the ____ controls what enters it.', '2. Describe a cell. (5 marks)']);
const fresh = (p: Paper): SessionState => ({ id: 's', paperId: p.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });
const FAST = { read: 50, edit: 150, landing: 300 };
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

class ScriptStt implements SttProvider {
  name = 'mock' as const;
  constructor(private dictation: string[] = [], private commands: string[] = [], private delayMs = 0, private commandDelayMs = 0) {}
  async transcribe(_a: Blob, req: SttRequest) {
    await tick(req.kind === 'command' ? this.commandDelayMs : this.delayMs);
    return { text: (req.kind === 'command' ? this.commands.shift() : this.dictation.shift()) ?? '', ms: 0 };
  }
}
/** Records what is spoken, and whether a command was being given at that moment. */
class SpyTts implements TtsProvider {
  name = 'silent' as const;
  spoken: { text: string; duringCommand: boolean }[] = [];
  engine?: Engine;
  speak(text: string) {
    this.spoken.push({ text, duringCommand: Boolean(this.engine?.inCommand) });
    return Promise.resolve();
  }
  stop() {}
}
/**
 * Like the real microphone: speech in progress becomes a piece when the voice detector is paused or stopped
 * (submitUserSpeechOnPause), and stopping a command recording takes a moment.
 */
class VadCapture implements CaptureLike {
  engine!: Engine;
  talking = false;
  constructor(private stopCommandMs = 0) {}
  speak() {
    this.talking = true;
  }
  private flush() {
    if (this.talking) {
      this.talking = false;
      this.engine.onPiece(new Blob(['clip']), 1000);
    }
  }
  async startDictation() {}
  async stopDictation() {
    this.flush();
  }
  async pauseVad() {
    this.flush();
  }
  async resumeVad() {}
  async startCommand() {}
  async stopCommand() {
    if (this.stopCommandMs) await tick(this.stopCommandMs);
    return new Blob(['clip']);
  }
}
function make(p: Paper, stt: SttProvider = new ScriptStt(), capture: VadCapture | null = null) {
  const tts = new SpyTts();
  const e = new Engine({ paper: p, session: fresh(p), stt, tts, capture, sync: new ServerSync(false), ephemeral: true, waits: FAST });
  tts.engine = e;
  if (capture) capture.engine = e;
  return { e, tts };
}
const texts = (e: Engine, qi = e.session.currentQuestion) => e.session.answers[e.paper.questions[qi].id].sentences.map(sentenceText);
const said = (e: Engine) => e.captions.at(-1)!.text;

describe('commands that decide where the next words go wait for the words before them', () => {
  it('"new paragraph" breaks before the next words, not before the words still being written down', async () => {
    const { e } = make(WRITTEN, new ScriptStt(['Second idea ends here.'], [], 80));
    await e.dictateText('First idea.');
    e.onPiece(new Blob(['clip']), 1000);
    await e.runCommandText('new paragraph');
    await e.dictateText('Third idea starts the paragraph.');
    const s = e.answer.sentences;
    expect(s.map((x) => Boolean(x.paragraphBreak))).toEqual([false, false, true]);
  });

  it('"blank 2" said while blank 1\'s words are being written down leaves them in blank 1', async () => {
    const { e } = make(BLANKS, new ScriptStt(['mitochondria'], [], 80));
    e.onPiece(new Blob(['clip']), 1000);
    await e.runCommandText('blank 2');
    await e.dictateText('cell membrane');
    expect(e.answer.blanks).toEqual(['mitochondria', 'cell membrane']);
  });
});

describe('moving to another question while the last words land', () => {
  it('says what was added to the question listened on first, then reads the new question', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(WRITTEN, new ScriptStt(['Plant cells have a cell wall.'], [], 120), cap);
    await e.startListening();
    cap.speak();
    const stopping = e.stopListening();
    await e.runCommandText('next question');
    await stopping;
    expect(texts(e, 0)).toEqual(['Plant cells have a cell wall.']);
    // the move waits for the stop: its summary is heard in full, then the new question
    const spoken = tts.spoken.map((x) => x.text);
    expect(spoken).not.toContain('Stopped. Nothing was added.');
    expect(spoken.indexOf('Stopped. You added: Plant cells have a cell wall.')).toBeGreaterThanOrEqual(0);
    expect(spoken.indexOf('Stopped. You added: Plant cells have a cell wall.')).toBeLessThan(spoken.findIndex((t) => t.startsWith('Question 2 of 2')));
    expect(spoken.at(-1)).toMatch(/^Question 2 of 2/);
  });
});

describe('hold to talk: a quick tap of C', () => {
  it('never leaves Swarlekh stuck recording a command', async () => {
    const cap = new VadCapture(120);
    const { e } = make(WRITTEN, new ScriptStt(['Held words.'], ['Time left.']), cap);
    e.started = true;
    e.session.holdToTalk = true;
    await e.holdDown();
    const down = e.commandDown();
    await tick(40);
    await e.commandUp(); // C let go while the hold was still being suspended
    await down;
    await e.holdUp(); // Space let go
    await tick(400);
    expect(e.inCommand).toBe(false);
    expect(e.holding).toBe(false);
    expect(e.state).not.toBe('command');
    expect(texts(e)).toEqual(['Held words.']);
  });
});

describe('"add after sentence N"', () => {
  it('keeps its place after the inserted words are scratched', async () => {
    const { e } = make(WRITTEN);
    await e.dictateText('Alpha one. Bravo two. Charlie three.');
    await e.runCommandText('add after sentence 1');
    await e.dictateText('Wrong insert.');
    await e.runCommandText('scratch that');
    await e.dictateText('Right insert.');
    expect(texts(e)).toEqual(['Alpha one.', 'Right insert.', 'Bravo two.', 'Charlie three.']);
  });

  it('still applies to words that land after the stop has stopped waiting', async () => {
    const cap = new VadCapture();
    const { e } = make(WRITTEN, new ScriptStt(['Inserted sentence.'], [], 500), cap);
    await e.dictateText('First. Second.');
    await e.runCommandText('add after sentence 1');
    await e.startListening();
    cap.speak();
    await e.stopListening(); // gives up waiting after 300 ms
    await tick(400);
    expect(texts(e)).toEqual(['First.', 'Inserted sentence.', 'Second.']);
  });
});

describe('the reply to "which sentence?" after a replace', () => {
  const twice = async () => {
    const { e } = make(WRITTEN);
    await e.dictateText('A cell is small. The cell divides. Every cell grows. One cell dies.');
    await e.runCommandText('replace cell with tissue');
    return e;
  };
  it('takes the number after "sentence" ("for sentence 2" is 2, not 4)', async () => {
    const e = await twice();
    await e.runCommandText('for sentence 2');
    expect(texts(e)[1]).toBe('The tissue divides.');
  });
  it('"the one in sentence 3" is 3, and "the second one" is 2', async () => {
    let e = await twice();
    await e.runCommandText('the one in sentence 3');
    expect(texts(e)[2]).toBe('Every tissue grows.');
    e = await twice();
    await e.runCommandText('the second one');
    expect(texts(e)[1]).toBe('The tissue divides.');
  });
  it('is not dropped by a piece that adds nothing (noise)', async () => {
    const e = await twice();
    await e.dictateText('um');
    await e.runCommandText('sentence 2');
    expect(texts(e)[1]).toBe('The tissue divides.');
  });
  it('says so when new words dropped the replace while it waited', async () => {
    const { e } = make(WRITTEN, new ScriptStt(['New words arrive.'], [], 30));
    await e.dictateText('A cell is small. The cell divides.');
    await e.runCommandText('replace cell with tissue');
    e.onPiece(new Blob(['clip']), 1000);
    await e.runCommandText('sentence 2');
    expect(said(e)).toMatch(/replace was not done/);
  });
});

describe('an objective answer taken while C is held', () => {
  it('is confirmed after C is let go, not spoken over the command', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(MCQ, new ScriptStt(['option B'], ['next question'], 20, 20), cap);
    await e.startListening();
    cap.speak();
    await e.commandDown(); // pauses the voice detector: "option B" becomes a piece
    await tick(100); // it lands while C is still held
    expect(tts.spoken.filter((x) => x.duringCommand)).toEqual([]);
    await e.commandUp();
    const order = tts.spoken.map((x) => x.text);
    expect(order.findIndex((t) => t.startsWith('Recorded: option B'))).toBeGreaterThanOrEqual(0);
    expect(order.findIndex((t) => t.startsWith('Recorded: option B'))).toBeLessThan(order.findIndex((t) => t.startsWith('Question 2 of 2')));
  });
});

describe('submitting while listening', () => {
  it('turns the microphone off first; later speech is not added', async () => {
    const cap = new VadCapture();
    const { e } = make(WRITTEN, new ScriptStt(['One more point.', 'Phew I am done.']), cap);
    await e.dictateText('Plants need sunlight.');
    await e.runCommandText('submit');
    await e.startListening();
    cap.speak();
    await e.runCommandText('confirm');
    expect(e.session.submitted).toBe(true);
    expect(e.listening).toBe(false);
    cap.speak();
    await cap.pauseVad();
    await tick(50);
    expect(texts(e)).toEqual(['Plants need sunlight.', 'One more point.']);
  });
});

describe('X pressed straight after speaking', () => {
  it('scratches speech the voice detector had not cut yet, not the sentence before it', async () => {
    const cap = new VadCapture();
    const { e } = make(WRITTEN, new ScriptStt(['Plants need sunlight.', 'Oops wrong words here.']), cap);
    await e.startListening();
    cap.speak();
    await cap.pauseVad();
    await tick(20);
    cap.speak(); // still inside the detector's silence window
    await e.execute({ type: 'scratch' }, 'X key');
    expect(texts(e)).toEqual(['Plants need sunlight.']);
    expect(e.captions.map((c) => c.text)).toContain('Scratched: Oops wrong words here.');
  });
});

describe('fill in the blanks: scratch that', () => {
  it('removes the blank answered last', async () => {
    const { e } = make(BLANKS);
    await e.runCommandText('blank 2');
    await e.dictateText('membrane');
    await e.dictateText('nucleus'); // goes into blank 1
    await e.runCommandText('scratch that');
    expect(e.answer.blanks).toEqual(['', 'membrane']);
  });
});

describe('the recording behind an objective answer', () => {
  it('goes back with the answer on undo', async () => {
    const { e } = make(MCQ, new ScriptStt(['option B', 'option C']));
    e.onPiece(new Blob(['clip']), 1000);
    await tick(30);
    const first = e.answer.pieceId;
    e.onPiece(new Blob(['clip']), 1000);
    await tick(30);
    expect(e.answer.pieceId).not.toBe(first);
    await e.runCommandText('undo');
    expect(e.answer.choice).toBe('B');
    expect(e.answer.pieceId).toBe(first);
  });

  it('a clip recognition gave up on is logged for the exam room', async () => {
    const stt: SttProvider = { name: 'mock', transcribe: () => Promise.reject(new ClipError('bad clip')) };
    const { e } = make(WRITTEN, stt);
    e.onPiece(new Blob(['clip']), 4000);
    await tick(1300);
    expect(Object.values(e.session.pieces)[0].gaveUp).toBe(true);
    expect(e.session.log.some((x) => x.type === 'piece-failed')).toBe(true);
  });
});

describe('demo stopped mid-dictation', () => {
  it('stops listening silently', async () => {
    const cap = new VadCapture();
    const { e } = make(WRITTEN, new ScriptStt(), cap);
    await e.startListening();
    e.halt();
    expect(e.listening).toBe(false);
    expect(e.state).toBe('idle');
  });
});

describe('cleanup keeps numbers and real repeats', () => {
  it('a decimal point or "e.g." does not end a sentence', () => {
    expect(splitSentences('So the speed is 2.5 metres per second.')).toEqual(['So the speed is 2.5 metres per second.']);
    expect(splitSentences('g = 9.8 m/s2. The mass is 0.5 kg.')).toEqual(['g = 9.8 m/s2.', 'The mass is 0.5 kg.']);
    expect(splitSentences('Metals, e.g. iron, conduct heat.')).toEqual(['Metals, e.g. iron, conduct heat.']);
    expect(splitSentences('Plants need light. Animals need food.')).toEqual(['Plants need light.', 'Animals need food.']);
  });
  it('a word said twice in Hindi, and "had had", are kept; "the the" is not', () => {
    expect(cleanText('पौधे धीरे धीरे बढ़ते हैं।')).toBe('पौधे धीरे धीरे बढ़ते हैं।');
    expect(cleanText('यह बार बार होता है।')).toBe('यह बार बार होता है।');
    expect(cleanText('He had had enough water.')).toBe('He had had enough water.');
    expect(cleanText('the the cat')).toBe('the cat');
  });
});

describe('dashes read aloud', () => {
  it.each([
    ['Solve: x^2 – 5x + 6 = 0', 'Solve: x squared minus 5x + 6 = 0'],
    ['3x – 11', '3x minus 11'],
    ['A^2 – B^2', 'A squared minus B squared'],
    ['(AB – BA)', '(AB minus BA)'],
    ['{– 5, – 4, – 3}', '{minus 5, minus 4, minus 3}'],
    ['Find the roots of 2x^2 – 3x – 5 = 0', 'Find the roots of 2x squared minus 3x minus 5 = 0'],
    ['Evaluate 1/(1 – x)', 'Evaluate 1/(1 minus x)'],
    ['ΔG° = ΔH° – TΔS°', 'delta G degrees = delta H degrees minus T delta S degrees'],
    ['In an A.P., if a14 – a8 = 24', 'In an A.P., if a14 minus a8 = 24'],
    ['Economic Survey 2024 – 25', 'Economic Survey 2024 to 25'],
    ['till 2025 – 26 find the value', 'till 2025 to 26 find the value'],
    ['Section B – 10 marks', 'Section B, 10 marks'],
    ['Mumbai – Pune', 'Mumbai, Pune'],
  ])('%s', (input, out) => expect(forSpeech(input)).toBe(out));
});

describe('typed and pasted papers', () => {
  const sig = (block: string) => parseQuestions(block).map((q) => `${q.kind ?? 'written'} ${q.marks} ${q.text}${q.options ? ` [${q.options.join(' / ')}]` : ''}`);
  it('options that end in a bracketed number stay options', () => {
    expect(sig('1. In the array P, which element holds "Scanner"? (2 marks)\nA) P[1][1]\nB) P[0][1]\nC) P[1][2]\nD) P[0][0]\n2. Define a class.')).toEqual([
      'mcq 2 In the array P, which element holds "Scanner"? [P[1][1] / P[0][1] / P[1][2] / P[0][0]]',
      'written 1 Define a class.',
    ]);
  });
  it('marks at the end of the last option belong to the question', () => {
    expect(sig('1. Which is a noble gas?\n(a) Helium\n(b) Oxygen\n(c) Nitrogen\n(d) None of these [1]')).toEqual(['mcq 1 Which is a noble gas? [Helium / Oxygen / Nitrogen / None of these]']);
  });
  it('an option with a leftover heading stays an option, with a warning', () => {
    const qs = parseQuestions('1. Which is a waste? (1 mark)\nA) Plastic\nB) Paper\nC) Glass\nD) Composting PART II (50 Marks)');
    expect(qs).toHaveLength(1);
    expect(qs[0].options).toHaveLength(4);
    expect(qs.map(questionWarnings)[0].join(' ')).toMatch(/section heading/);
  });
  it('parts with their own marks are still questions, and the heading above them is flagged', () => {
    const qs = parseQuestions('1. Answer the following:\n(a) Define velocity. (2 marks)\n(b) Define acceleration. (2 marks)');
    expect(qs.map((q) => q.kind ?? 'written')).toEqual(['written', 'written', 'written']);
    expect(qs.map(questionWarnings)[0].join(' ')).toMatch(/heading for the parts below/);
  });
  it('marks and a word limit in separate brackets, either order; "Q.1" and "1(a)" labels', () => {
    const qs = parseQuestions('Q2) Write a note on pollution. (5 marks) (80 words)\n3. Describe. (80 words) (5 marks)\nQ.4 What is an atom?\n1(a) Define force.\n10 students went on a trip. How many?');
    expect(qs.map((q) => [q.text, q.marks, q.wordLimit ?? null, q.label ?? null])).toEqual([
      ['Write a note on pollution.', 5, 80, '2'],
      ['Describe.', 5, 80, '3'],
      ['What is an atom?', 1, null, '4'],
      ['Define force.', 1, null, '1(a)'],
      ['10 students went on a trip. How many?', 1, null, null],
    ]);
  });
  it('uploaded Word papers: "A) …" and "(a) …" options under a stem with marks are multiple choice', () => {
    for (const opts of [['A) Oxygen', 'B) Carbon dioxide', 'C) Nitrogen', 'D) Hydrogen'], ['(a) Oxygen', '(b) Carbon dioxide', '(c) Nitrogen', '(d) Hydrogen'], ['(a) Oxygen (b) Carbon dioxide (c) Nitrogen (d) Hydrogen']]) {
      const r = importPaper([['Science Quiz', '1. Which gas do plants absorb? (1 mark)', ...opts, '2. Define osmosis. (2 marks)']]);
      const q = parseQuestions(r.text)[0];
      expect(q.kind).toBe('mcq');
      expect(q.options).toEqual(['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Hydrogen']);
    }
    const n = parseQuestions(importPaper([['Maths Quiz', '1. What is 2 + 2?', 'A) 3', 'B) 4', 'C) 5', 'D) 6', '2. Define a prime number. (2 marks)']]).text)[0];
    expect([n.kind, n.marks, n.options]).toEqual(['mcq', 1, ['3', '4', '5', '6']]);
  });
});

describe('summary and export', () => {
  const s = (): SessionState => ({
    ...fresh(WRITTEN), startedAt: 0,
    log: [
      { t: 0, type: 'command', detail: 'scratch' },
      { t: 1000, type: 'submit' },
      { t: 2000, type: 'command', detail: 'scratch' },
      { t: 3000, type: 'command', detail: 'undo' },
    ],
  });
  it('commands refused after submitting are not counted as corrections', () => {
    expect(summarise(WRITTEN, s()).corrections).toBe(1);
  });
  it('the CSV quotes and escapes values', () => {
    expect(csvValue('Class 10 "Science", Set A')).toBe('"Class 10 ""Science"", Set A"');
    expect(csvValue('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(summaryCsv({ ...WRITTEN, title: 'A "B", C' }, s())).toContain('paper,"A ""B"", C"');
  });
});

describe('exam room', () => {
  it('names an objective answer plainly', () => {
    expect(describeEvent({ t: 0, type: 'answer', detail: 'question 3: Option B: Carbon dioxide' })).toBe('Answered question 3: Option B: Carbon dioxide');
  });
  it('sessions left untouched for hours are not listed as in the room', () => {
    const r = roomSummary(WRITTEN, { ...fresh(WRITTEN), startedAt: 0 }, 7 * 3600 * 1000);
    expect(isStale(r)).toBe(true);
    expect(isStale(roomSummary(WRITTEN, { ...fresh(WRITTEN), startedAt: 0 }, 60 * 1000))).toBe(false);
    expect(isStale(roomSummary(WRITTEN, fresh(WRITTEN), 2 * 3600 * 1000))).toBe(true); // never started
  });
});

describe('speech recognition errors', () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = (status: number, body: object) => vi.stubGlobal('fetch', async () => new Response(JSON.stringify(body), { status }));
  it('a 503 that is not about the key is retried as an outage, not reported as a missing key', async () => {
    reply(503, { error: 'upstream', message: 'Service Unavailable' });
    await expect(new SarvamStt().transcribe(new Blob(['x']), { kind: 'dictation', language: 'en-IN', keyterms: [] })).rejects.toBeInstanceOf(NetworkError);
  });
  it('a 503 about the key is still a key problem', async () => {
    reply(503, { error: 'key_not_set' });
    await expect(new SarvamStt().transcribe(new Blob(['x']), { kind: 'dictation', language: 'en-IN', keyterms: [] })).rejects.toBeInstanceOf(KeyNotSetError);
  });
});

describe('moving past the first or last question', () => {
  it('says there is nothing there and stays put', async () => {
    const { e } = make(WRITTEN);
    await e.execute({ type: 'prev_question' }, 'Left arrow key');
    expect(said(e)).toBe('There is no question before this one.');
    expect(e.session.currentQuestion).toBe(0);
    await e.execute({ type: 'next_question' }, 'Right arrow key');
    expect(e.session.currentQuestion).toBe(1);
    await e.execute({ type: 'next_question' }, 'Right arrow key');
    expect(said(e)).toBe('The question paper ends after this question.');
    expect(e.session.currentQuestion).toBe(1);
  });
});

// ---- final review (before commit) ----

describe('a stop still landing is reported before the next command acts', () => {
  it('X straight after saying an option: "Recorded" is heard first, then "Removed", and nothing is left recorded', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(MCQ, new ScriptStt(['option B'], [], 30), cap);
    await e.startListening();
    cap.speak();
    await e.execute({ type: 'scratch' }, 'X key');
    await tick(50);
    const spoken = tts.spoken.map((x) => x.text);
    expect(e.answer.choice).toBeUndefined();
    expect(spoken.at(-1)).toMatch(/^Removed: Option B/);
    expect(spoken.findIndex((t) => t.startsWith('Recorded: option B'))).toBeLessThan(spoken.findIndex((t) => t.startsWith('Removed')));
  });

  it('→ straight after letting go of Space: the refusal for question 1 is heard in full before question 2', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(MCQ, new ScriptStt(['banana'], [], 100), cap);
    e.started = true;
    e.session.holdToTalk = true;
    await e.holdDown();
    const up = e.holdUp();
    await e.execute({ type: 'next_question' }, 'Right arrow key');
    await up;
    const spoken = tts.spoken.map((x) => x.text);
    const refused = spoken.findIndex((t) => t.startsWith('I heard "banana". Nothing was recorded'));
    expect(refused).toBeGreaterThanOrEqual(0);
    expect(refused).toBeLessThan(spoken.findIndex((t) => t.startsWith('Question 2 of 2')));
    expect(spoken.at(-1)).toMatch(/^Question 2 of 2/);
  });

  it('a stop summary held back while C was held is said before the command\'s reply', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(WRITTEN, new ScriptStt(['Plant cells have walls.'], ['next question'], 40, 10), cap);
    await e.startListening();
    cap.speak();
    const stop = e.stopListening();
    await e.commandDown();
    await tick(80); // the words land while C is held
    await e.commandUp();
    await stop;
    const spoken = tts.spoken.map((x) => x.text);
    expect(spoken.indexOf('Stopped. You added: Plant cells have walls.')).toBeGreaterThanOrEqual(0);
    expect(spoken.indexOf('Stopped. You added: Plant cells have walls.')).toBeLessThan(spoken.findIndex((t) => t.startsWith('Question 2 of 2')));
  });
});

describe('after a command that says nothing', () => {
  it('"stop" while listening leaves the voice detector listening again', async () => {
    const cap = new VadCapture();
    const resumed: number[] = [];
    cap.resumeVad = async () => void resumed.push(1);
    const { e } = make(WRITTEN, new ScriptStt([], ['stop']), cap);
    await e.startListening();
    await e.commandDown();
    await e.commandUp();
    expect(e.listening).toBe(true);
    expect(resumed.length).toBeGreaterThan(0);
  });

  it('an answer taken during a C press whose command was not heard is still confirmed', async () => {
    const cap = new VadCapture();
    cap.stopCommand = async () => null as unknown as Blob; // nothing recorded for the command
    const { e, tts } = make(MCQ, new ScriptStt(['option B'], [], 10), cap);
    await e.startListening();
    cap.speak();
    await e.commandDown();
    await tick(40);
    await e.commandUp();
    await tick(40);
    expect(tts.spoken.map((x) => x.text)).toContain('Recorded: option B, Carbon dioxide.');
  });
});

describe('demo stopped while a reply is on its way', () => {
  it('nothing more is spoken', async () => {
    const cap = new VadCapture();
    const { e, tts } = make(WRITTEN, new ScriptStt(['Words.'], [], 60), cap);
    await e.startListening();
    cap.speak();
    const stop = e.stopListening();
    e.halt();
    await stop;
    expect(tts.spoken.map((x) => x.text).filter((t) => t.startsWith('Stopped'))).toEqual([]);
  });
});

describe('X pressed while Space is held', () => {
  it('the words so far become a piece first, so X scratches them; recording carries on', async () => {
    const cap = new VadCapture();
    const { e } = make(WRITTEN, new ScriptStt(['Wrong words.'], []), cap);
    await e.dictateText('Plants need light.');
    e.started = true;
    e.session.holdToTalk = true;
    await e.holdDown();
    await e.execute({ type: 'scratch' }, 'X key');
    expect(texts(e)).toEqual(['Plants need light.']);
    expect(e.holding).toBe(true); // Space is still held
  });
});

describe('dashes: final review cases', () => {
  it.each([
    ['Find the value of 5 – (–3)', 'Find the value of 5 minus (minus 3)'],
    ['strong C – C bond', 'strong C, C bond'],
    ['Draw the V – I graph', 'Draw the V, I graph'],
    ['CH3 – NH2', 'CH3, NH2'],
    ['Match: A – 1, B – 2', 'Match: A, 1, B, 2'],
    ['C – 1', 'C, 1'],
    ['100 – 200', '100, 200'],
    ['| a – b | = | a | – | b |', '| a minus b | = | a | minus | b |'],
    ['b – = 2;', 'b minus equals 2;'],
    ['7 – 3x', '7 minus 3x'],
    ['√3 – 1', 'square root of 3 minus 1'],
    ['Rs 500 – 600', 'Rs 500 to 600'],
    ['The presence of –OH group, x = 2', 'The presence of –OH group, x = 2'],
  ])('%s', (input, out) => expect(forSpeech(input)).toBe(out));
});

describe('importer and paste: final review cases', () => {
  const first = (lines: string[]) => parseQuestions(importPaper([['Science Test', ...lines, '2. Define osmosis. (2 marks)']]).text)[0];
  it('lettered parts under "the following" stay one written question', () => {
    expect(first(['1. Name the following: (3 marks)', '(a) Unit of force (b) Unit of power (c) Unit of energy']).kind).toBeUndefined();
    expect(first(['1. Give reasons for the following.', 'a) Ice floats on water.', 'b) Sky looks blue.', 'c) Iron rusts in moist air.', 'd) Salt dissolves in water.']).kind).toBeUndefined();
    expect(first(['1. Choose any two and explain: (4 marks)', '(a) Osmosis', '(b) Diffusion', '(c) Transpiration', '(d) Respiration']).kind).toBeUndefined();
  });
  it('lettered options under a stem that asks to choose are multiple choice', () => {
    expect(first(['1. Which gas do plants absorb? (1 mark)', 'a) Oxygen', 'b) Carbon dioxide', 'c) Nitrogen', 'd) Hydrogen']).options).toEqual(['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Hydrogen']);
  });
  it('array options keep their index', () => {
    const q = parseQuestions('1. Which gives 8? (1 mark)\nA) x[0]\nB) x[2]\nC) x(1)\nD) x[1]')[0];
    expect(q.options).toEqual(['x[0]', 'x[2]', 'x(1)', 'x[1]']);
  });
  it('the "options run into the question" warning is for choice questions only', () => {
    const warn = (text: string) => questionWarnings(parseQuestions(`1. ${text}`)[0]).some((w) => /run into the question/.test(w));
    expect(warn('Which gas do plants absorb? (a) Oxygen (b) Carbon dioxide (c) Nitrogen (d) Hydrogen')).toBe(true);
    expect(warn('Explain the following functions of money: (a) Measure of value (b) Store of value (c) Medium of exchange')).toBe(false);
    expect(warn('(a) Identify the type of exploitation. (b) Suggest a remedy.')).toBe(false);
  });
});

describe('dashes: follow-up check cases', () => {
  it.each([
    ['A – B', 'A minus B'],
    ['x – 6', 'x minus 6'],
    ['d – a', 'd minus a'],
    ['400 – 700 nm', '400, 700 nm'],
    ['pH 6.5 – 7.5', 'pH 6.5, 7.5'],
    ['C – Cl', 'C, Cl'],
    ['UK – USA', 'UK, USA'],
    ['(क) – (ii)', '(क), (ii)'],
    ['(a) – (iii)', '(a), (iii)'],
    ['Calculate the loss: ₹ 1200 – 950', 'Calculate the loss: ₹ 1200 minus 950'],
  ])('%s', (input, out) => expect(forSpeech(input)).toBe(out));
});

describe('importer: follow-up check cases', () => {
  const first = (lines: string[]) => parseQuestions(importPaper([['Science Test', ...lines, '2. Define osmosis. (2 marks)']]).text)[0];
  it('a riddle or a passage with parts a) to d) stays one written question', () => {
    expect(first(['1. Who am I? (4 marks)', 'a) I am the largest planet.', 'b) I am called the red planet.', 'c) I am closest to the Sun.', 'd) I have beautiful rings.']).kind).toBeUndefined();
    expect(first(['1. Read the passage, which is about a boy, and answer the questions below. (4 marks)', '(a) Where did Ravi live?', '(b) Who was his friend?', '(c) What did he buy?', '(d) Why was he sad?']).kind).toBeUndefined();
  });
  it('"Which of the following …?" with its marks and lettered options is multiple choice', () => {
    for (const opts of [['a) Neon', 'b) Oxygen', 'c) Nitrogen', 'd) Hydrogen'], ['(a) Neon', '(b) Oxygen', '(c) Nitrogen', '(d) Hydrogen'], ['(a) Neon (b) Oxygen (c) Nitrogen (d) Hydrogen']]) {
      const q = first(['1. Which of the following is a noble gas? (1 mark)', ...opts]);
      expect(q.kind).toBe('mcq');
      expect(q.options).toEqual(['Neon', 'Oxygen', 'Nitrogen', 'Hydrogen']);
    }
  });
});
