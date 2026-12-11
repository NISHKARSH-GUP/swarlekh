// Scripted demo: drives the real engine through the mock speech provider. No microphone, no key.
// Every "student" line goes through the same path as real audio: piece saved → transcribed → cleaned → appended.
import { Engine, type CaptureLike } from '../engine/engine';
import { MockStt } from '../speech/stt';
import type { TtsProvider } from '../speech/tts';
import { ServerSync } from '../engine/persist';
import type { Paper, SessionState, LanguageCode } from '../../../shared/types';

export type DemoStep =
  | { t: 'narrate'; text: string }
  | { t: 'begin' }
  | { t: 'listen' }
  | { t: 'stop' }
  | { t: 'dictate'; text: string; heardAs?: string } // heardAs: what recognition returns (to show a mistake)
  | { t: 'command'; text: string; heardAs?: string }
  | { t: 'clock'; ms: number }; // advance the demo's fixed clock, so "time left" is always the same sentence

export const DEMO_SCRIPT: DemoStep[] = [
  { t: 'narrate', text: 'Swarlekh reads each question aloud. The student never needs the screen.' },
  { t: 'begin' },
  { t: 'narrate', text: 'The student presses Space and speaks. Each natural pause cuts a piece, which is saved, then transcribed.' },
  { t: 'listen' },
  { t: 'dictate', text: 'Photosynthesis is how green plants make their own food.' },
  { t: 'dictate', text: 'Chlorophyll absorbs light energy from the sun.', heardAs: 'Chlorophyll absorbs light energy from the son.' },
  { t: 'dictate', text: 'The raw materials are carbon dioxide and water.' },
  { t: 'narrate', text: 'The student presses Space again. Swarlekh reads back what was just added.' },
  { t: 'stop' },
  { t: 'narrate', text: 'Recognition wrote "son" instead of "sun". The student hears it, holds C and corrects it by voice.' },
  { t: 'command', text: 'Replace son with sun.' },
  { t: 'narrate', text: 'Any sentence can be read back by number.' },
  { t: 'command', text: 'Read sentence 2.' },
  { t: 'narrate', text: 'A false start is removed with one command, and every change can be undone.' },
  { t: 'listen' },
  { t: 'dictate', text: 'I think, no wait.' },
  { t: 'stop' },
  { t: 'command', text: 'Scratch that.' },
  { t: 'command', text: 'Word count.' },
  { t: 'clock', ms: 4.5 * 60000 },
  { t: 'command', text: 'Time left.' },
  { t: 'narrate', text: 'When finished, the student submits. Swarlekh speaks a summary and waits for confirmation.' },
  { t: 'command', text: 'Submit.' },
  { t: 'command', text: 'Confirm.' },
  { t: 'narrate', text: 'That is the whole loop. Nothing in this demo was saved.' },
];

/** Capture stand-in: no microphone. The driver feeds pieces directly. */
export class DemoCapture implements CaptureLike {
  async startDictation() {}
  async stopDictation() {}
  async pauseVad() {}
  async resumeVad() {}
  async startCommand() {}
  async stopCommand() {
    return new Blob([new Uint8Array(64)], { type: 'audio/webm' });
  }
}

export interface DemoView {
  narration: string;
  student: string;
  step: number;
  total: number;
  done: boolean;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class DemoDriver {
  view: DemoView = { narration: '', student: '', step: 0, total: DEMO_SCRIPT.length, done: false };
  private stopped = false;
  onChange?: () => void;

  constructor(
    private engine: Engine,
    private stt: MockStt,
    private pace: { charMs: number; gapMs: number },
    private clock?: (ms: number) => void,
    /** Plays the student's line in a second voice (pre-recorded). Without it, the driver just waits. */
    private studentSay?: (text: string) => Promise<void>,
  ) {}

  private async student(text: string) {
    if (this.studentSay) await this.studentSay(text);
    else await sleep(Math.max(200, text.length * this.pace.charMs)); // speaking time
  }

  private set(v: Partial<DemoView>) {
    this.view = { ...this.view, ...v };
    this.onChange?.();
  }

  /** Wait until the engine is quiet: not speaking, nothing being transcribed. */
  private async settle() {
    for (let i = 0; i < 600 && !this.stopped; i++) {
      if (!this.engine.speaking && this.engine.pending.length === 0 && !this.engine.inCommand) return;
      await sleep(50);
    }
  }

  stop() {
    this.stopped = true;
    this.engine.halt();
  }

  async run() {
    for (let i = 0; i < DEMO_SCRIPT.length && !this.stopped; i++) {
      const s = DEMO_SCRIPT[i];
      this.set({ step: i + 1 });
      switch (s.t) {
        case 'narrate':
          this.set({ narration: s.text, student: '' });
          await sleep(this.pace.gapMs * 2);
          break;
        case 'begin':
          await this.engine.begin();
          break;
        case 'listen':
          await this.engine.startListening();
          break;
        case 'stop':
          await this.engine.stopListening();
          break;
        case 'dictate': {
          this.set({ student: s.text });
          await this.student(s.text);
          if (this.stopped) break; // stopped while the student was speaking: nothing more is added
          this.stt.push({ text: s.heardAs ?? s.text, delayMs: Math.min(400, this.pace.gapMs) });
          this.engine.onPiece(new Blob([new Uint8Array(64)], { type: 'audio/wav' }), s.text.length * 60);
          await sleep(this.pace.gapMs);
          break;
        }
        case 'clock':
          this.clock?.(s.ms);
          break;
        case 'command': {
          await this.engine.commandDown();
          this.set({ student: `(holding C) ${s.text}` });
          await this.student(s.text);
          if (this.stopped) break; // the command is not run once the demo is stopped
          this.stt.push({ text: s.heardAs ?? s.text, delayMs: Math.min(300, this.pace.gapMs) });
          await this.engine.commandUp();
          break;
        }
      }
      await this.settle();
      await sleep(this.pace.gapMs);
    }
    this.set({ done: true, student: '' });
  }
}

/** Fixed start time: the demo says exactly the same sentences on every run, so its voice can be pre-recorded. */
const DEMO_T0 = Date.UTC(2026, 10, 27, 4, 0, 0);

export function freshDemoSession(paper: Paper): SessionState {
  return { id: 'demo', paperId: paper.id, createdAt: DEMO_T0, updatedAt: DEMO_T0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false };
}

/** The demo engine, shared by the app and by the script that records the demo's voice. */
/** Everything the student says in the demo, for recording in the student's voice. */
export const STUDENT_LINES = DEMO_SCRIPT.flatMap((s) => (s.t === 'dictate' || s.t === 'command' ? [s.text] : []));
/** The student's voice: a male conversational Sarvam voice, distinct from Swarlekh's narrator. */
export const STUDENT_VOICE = 'dev_en_conversational';

export function createDemo(
  paper: Paper,
  tts: TtsProvider,
  pace: { charMs: number; gapMs: number },
  studentSay?: (text: string) => Promise<void>,
) {
  let clock = DEMO_T0;
  const stt = new MockStt();
  const engine = new Engine({
    paper,
    session: freshDemoSession(paper),
    stt,
    tts,
    capture: new DemoCapture(),
    sync: new ServerSync(false),
    ephemeral: true,
    now: () => clock,
  });
  const driver = new DemoDriver(engine, stt, pace, (ms) => (clock += ms), studentSay);
  return { engine, stt, driver };
}

/** Run the demo with no audio and return every (text, language) it speaks, in order. */
export async function collectDemoSpeech(paper: Paper): Promise<{ text: string; lang: LanguageCode }[]> {
  const said: { text: string; lang: LanguageCode }[] = [];
  const recorder: TtsProvider = {
    name: 'silent',
    speak: async (text, lang) => {
      said.push({ text, lang });
    },
    stop: () => {},
  };
  const { engine, driver } = createDemo(paper, recorder, { charMs: 0, gapMs: 0 });
  await driver.run();
  engine.dispose();
  return said;
}
