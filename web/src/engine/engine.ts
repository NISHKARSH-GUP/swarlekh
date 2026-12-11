// The writing engine: state machine, command execution, persistence hooks. No React in here,
// so tests and the scripted demo can drive it directly.
import type { Answer, LanguageCode, Paper, Piece, SessionState } from '../../../shared/types';
import { cleanText, wordCount } from '../../../shared/cleanup';
import { matchCommand, COMMAND_KEYTERMS, COMMAND_KEYTERMS_HI, normalise, type Intent } from '../../../shared/commands';
import { readNumber } from '../../../shared/numbers';
import { questionKeyterms } from '../../../shared/keyterms';
import { HELP_SHORT, HELP_FULL, HELP_HI } from '../../../shared/phrases';
import { describeQuestion } from '../../../shared/describe';
export { HELP_FULL };
import {
  appendPiece, removePiece, deleteSentence, replaceText, sentenceText, answerWords, noSuchSentence, newId, History,
} from '../../../shared/document';
import { KeyNotSetError, NetworkError, type SttProvider } from '../speech/stt';
import { nextRate, type TtsProvider } from '../speech/tts';
import { play, setRecordingPulse } from '../speech/sounds';
import type { BrowserLiveStt } from '../speech/browser-stt';
import { recordChanges, recordSubmit, recordChoice } from '../../../shared/audit';
import { alternativesOf, choiceProblems, unansweredUnits, units, unitsAnswered } from '../../../shared/choice';
import {
  kindOf, isObjective, isAnswered, answerText, fillSentence, blankCount, blankWords, optionLetter, objectiveKeyterms, readTrueFalse, readMcq,
} from '../../../shared/objective';
import { saveLocal, putAudio, getAudio, type ServerSync, type Saved } from './persist';
import { VAD_TUNING } from '../config/keys';

export type UiState = 'idle' | 'listening' | 'command' | 'speaking';

export interface Caption {
  id: number;
  text: string;
  kind: 'say' | 'error';
}
export interface LastCommand {
  heard: string;
  said: string;
  undoable: boolean;
}

export interface CaptureLike {
  startDictation(): Promise<void>;
  stopDictation(): Promise<void>;
  pauseVad(): Promise<void>;
  resumeVad(): Promise<void>;
  startCommand(opts?: { preRollMs?: number }): Promise<void>;
  stopCommand(): Promise<Blob | null>;
  /** Optional: open the microphone early so the first command already has pre-roll. */
  warmUp?(opts?: { ifGranted?: boolean }): Promise<void>;
  /** True while the student is mid-utterance (VAD). Used to hold timer announcements for a gap. */
  userSpeaking?(): boolean;
}

export interface EngineDeps {
  paper: Paper;
  session: SessionState;
  history?: Saved['history'];
  stt: SttProvider | null; // null → typed input only
  tts: TtsProvider;
  capture: CaptureLike | null;
  sync: ServerSync;
  now?: () => number;
  /** Fallback ladder step 2: browser speech recognition, used only when stt is null. */
  live?: BrowserLiveStt;
  /** Demo mode: nothing is saved locally or on the server. */
  ephemeral?: boolean;
}

/**
 * One undo step holds only the answer that changed (not every answer), so 100 steps stay small even on a
 * long paper and fit in the browser's local storage (DECISIONS #33).
 */
export interface Snap {
  qid: string;
  answer: Answer;
}
/** Keep only well-formed steps (older saves stored whole-paper copies; those are dropped, answers are not). */
function validHistory(h: Saved['history']): Saved['history'] {
  const ok = (e: { before?: unknown; after?: unknown }) =>
    Boolean(e && (e.before as Snap)?.qid && (e.after as Snap)?.qid && (e.before as Snap).answer && (e.after as Snap).answer);
  if (!h) return undefined;
  return { past: (h.past ?? []).filter(ok), future: (h.future ?? []).filter(ok) };
}

export class Engine {
  paper: Paper;
  session: SessionState;
  history: History<Snap>;
  listening = false;
  inCommand = false;
  speaking = false;
  captions: Caption[] = [];
  lastCommand: LastCommand | null = null;
  /** Sentence ids the last command changed or read, for the sighted live view. */
  highlight: string[] = [];
  pending: Piece[] = []; // pieces captured but not yet appended
  keyMissing = false;
  micError: string | null = null;
  started = false;

  private deps: EngineDeps;
  private chain: Promise<void> = Promise.resolve();
  private addedThisRun: string[] = []; // sentence ids added since listening started
  private insertAt: number | undefined;
  private nextBreak: 'paragraph' | 'point' | undefined;
  /** Objective questions: what to say about the answer just taken, spoken once listening stops. */
  private objectiveReply: string | null = null;
  /** Fill in the blank: which blank the next words go into (0-based), when the student chose one. */
  private blankTarget: number | undefined;
  /** Hold to talk: Space is held now; when the current clip started; the 25 s split timer. */
  holding = false;
  private holdStartedAt = 0;
  private holdSplit: ReturnType<typeof setTimeout> | null = null;
  private settling = false;
  private pendingReplace: { from: string; to: string } | null = null;
  private pendingSubmit = false;
  private listeners = new Set<() => void>();
  private captionId = 0;
  private commandReleasedAt = 0;
  private commandDownAt = 0;
  private lastSpeechEnd = 0;
  private lastSpoken = '';
  private ticker: ReturnType<typeof setInterval> | null = null;

  constructor(deps: EngineDeps) {
    this.deps = deps;
    this.paper = deps.paper;
    this.session = deps.session;
    this.session.pieceOrder ??= [];
    this.session.metrics ??= { feedbackMs: [] };
    this.session.announced ??= [];
    this.history = History.from<Snap>(validHistory(deps.history), 100);
    for (const q of this.paper.questions) this.session.answers[q.id] ??= { questionId: q.id, sentences: [] };
    if (!deps.stt) this.keyMissing = true;
  }

  // ---------- observation ----------
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    // the quiet recording pulse plays exactly while the student's voice is being recorded (not while Swarlekh speaks)
    setRecordingPulse(this.state === 'listening');
    this.listeners.forEach((f) => f());
  }
  private now() {
    return (this.deps.now ?? Date.now)();
  }

  get state(): UiState {
    if (this.inCommand) return 'command';
    if (this.speaking) return 'speaking';
    if (this.listening) return 'listening';
    return 'idle';
  }
  /** Which rung of the fallback ladder is active. */
  get recognition(): 'sarvam' | 'mock' | 'browser' | 'typed' {
    if (this.deps.stt) return this.deps.stt.name;
    if (this.deps.live && !this.deps.live.broken && !this.micError) return 'browser';
    return 'typed';
  }
  private get useLive() {
    return this.recognition === 'browser';
  }

  get question() {
    return this.paper.questions[this.session.currentQuestion];
  }
  get answer(): Answer {
    return this.session.answers[this.question.id];
  }
  get language(): LanguageCode {
    return this.session.language ?? this.paper.language;
  }
  get timeLeftMs(): number | null {
    if (this.session.startedAt === undefined) return null;
    const total = (this.paper.durationMin + this.paper.extraTimeMin) * 60000;
    return Math.max(0, this.session.startedAt + total - this.now());
  }

  /** Persist after every change: locally at once, to the server debounced. */
  private commit() {
    this.session.updatedAt = this.now();
    // answer record: one entry per answer that changed, named after what caused it (DECISIONS #40)
    recordChanges(this.session, this.paper, this.session.log[this.session.log.length - 1]?.type ?? 'change', this.session.updatedAt);
    if (!this.deps.ephemeral) saveLocal({ session: this.session, history: this.history.toJSON() });
    this.deps.sync.scheduleSession(this.session);
    this.emit();
  }
  private log(type: SessionState['log'][number]['type'], detail?: string) {
    this.session.log.push({ t: this.now(), type, detail });
  }

  // ---------- speech out ----------
  async say(text: string, kind: Caption['kind'] = 'say') {
    this.captions = [...this.captions.slice(-5), { id: ++this.captionId, text, kind }];
    this.lastSpoken = text;
    const released = this.commandReleasedAt;
    this.commandReleasedAt = 0;
    // feedback latency: key release → first audio of the reply
    const onStart = released
      ? () => this.session.metrics!.feedbackMs.push({ kind: 'command', ms: Math.round(performance.now() - released) })
      : undefined;
    this.deps.tts.stop();
    this.speaking = true;
    this.log('speak-start');
    this.emit();
    await this.deps.capture?.pauseVad(); // never hear ourselves
    try {
      await this.deps.tts.speak(text, this.speechLang(text), this.rate, onStart);
    } finally {
      this.speaking = false;
      this.lastSpeechEnd = performance.now();
      this.log('speak-end');
      if (this.listening && !this.inCommand) await this.deps.capture?.resumeVad();
      this.emit();
    }
  }
  private speechLang(text: string): LanguageCode {
    // read Devanagari etc. with the answer language voice; fixed English prompts in English
    return /[^\u0000-ɏ -⁯]/.test(text) ? this.language : 'en-IN';
  }
  /**
   * Problems found while listening are not spoken then (speaking pauses recognition and would drop the
   * student's words). They get an error sound and a caption now, and are spoken when listening stops.
   */
  private deferred: string[] = [];
  notify(text: string) {
    if (!this.listening) return void this.say(text, 'error');
    play('error');
    this.captions = [...this.captions.slice(-5), { id: ++this.captionId, text, kind: 'error' }];
    if (!this.deferred.includes(text)) this.deferred.push(text);
    this.emit();
  }

  stopSpeech() {
    this.deps.tts.stop();
    if (this.speaking) this.lastSpeechEnd = performance.now();
    this.speaking = false;
    this.emit();
  }

  /** Reading speed (1 = normal). Kept with the session, so it survives a refresh. */
  get rate(): number {
    return this.session.speechRate ?? 1;
  }
  /** Step the reading speed and say the new speed at that speed. */
  async changeRate(dir: 1 | -1 | 0, heard = dir > 0 ? 'faster' : dir < 0 ? 'slower' : 'normal speed') {
    const before = this.rate;
    const next = dir === 0 ? 1 : nextRate(before, dir);
    this.session.speechRate = next;
    this.log('command', dir > 0 ? 'speech_faster' : dir < 0 ? 'speech_slower' : 'speech_normal');
    const times = `${next} times`;
    const said =
      dir !== 0 && next === before ? (dir > 0 ? `This is the fastest speed, ${times}.` : `This is the slowest speed, ${times}.`) :
      next === 1 ? 'Normal speed.' : `Speed ${times}.`;
    return this.feedback(heard, said, false);
  }

  setLanguage(code: LanguageCode) {
    this.session.language = code;
    this.commit();
  }

  // ---------- lifecycle ----------
  async begin() {
    if (this.started) return;
    this.started = true;
    const first = !this.session.startedAt;
    if (first) this.session.startedAt = this.now();
    this.startTicker();
    void this.deps.capture?.warmUp?.({ ifGranted: true }).catch(() => undefined); // microphone ready before the first command
    this.commit();
    const q = this.question;
    const intro = this.introText(first);
    await this.say(`${intro}${this.describeQuestion(q.number - 1)}`);
  }

  private startTicker() {
    this.ticker ??= setInterval(() => this.tick(), 1000);
  }
  dispose() {
    setRecordingPulse(false);
    if (this.ticker) clearInterval(this.ticker);
    this.deps.tts.stop();
  }
  private tick() {
    const left = this.timeLeftMs;
    if (left === null) return;
    const total = (this.paper.durationMin + this.paper.extraTimeMin) * 60000;
    const marks: [string, number, string][] = [
      ['half', total / 2, 'Half the time is left.'],
      ['10', 10 * 60000, '10 minutes left.'],
      ['5', 5 * 60000, '5 minutes left.'],
      ['1', 60000, '1 minute left.'],
    ];
    // Speaking pauses recognition, so while listening an announcement waits for a gap in the student's speech.
    const busy = this.speaking || this.inCommand || (this.listening && this.deps.capture?.userSpeaking?.());
    for (const [id, at, text] of marks) {
      if (left <= at && left > at - 60000 && total > at && !this.session.announced!.includes(id) && !busy) {
        this.session.announced!.push(id);
        this.commit();
        void this.say(text);
        break;
      }
    }
    this.emit();
  }

  introText(first: boolean) {
    const mins = this.paper.durationMin + this.paper.extraTimeMin;
    return first
      ? `Welcome. This is ${this.paper.title}, and you have ${mins} minutes. ` +
          'To answer, press Space and speak. Press Space again when you stop. ' +
          'To give a command, hold C, say it, and let go. Press H at any time for help. '
      : 'Welcome back. Your answers are just as you left them. ';
  }

  describeQuestion(i: number) {
    return describeQuestion(this.paper.questions, i, { answers: this.session.answers, choices: this.session.choices });
  }

  /** Ask the voice to prepare what will certainly be said soon: the welcome and every question. */
  prefetchSpeech() {
    const t = this.deps.tts;
    if (!t.prefetch) return;
    const first = !this.session.startedAt;
    t.prefetch(this.introText(first) + this.describeQuestion(this.session.currentQuestion), this.speechLang(this.question.text));
    this.paper.questions.forEach((q, i) => t.prefetch!(this.describeQuestion(i), this.speechLang(q.text)));
  }

  // ---------- listening ----------
  async toggleListening() {
    if (this.listening) return this.stopListening();
    return this.startListening();
  }

  async startListening() {
    if (this.listening || this.session.submitted) return;
    if (!this.started) this.started = true, this.startTicker(), (this.session.startedAt ??= this.now());
    this.stopSpeech();
    if (this.useLive) {
      this.listening = true;
      this.addedThisRun = [];
      this.log('listen-start');
      play('on');
      this.emit();
      this.deps.live!.onBroken = () => void this.liveBroken();
      this.deps.live!.start(this.language, (text) => {
        play('piece');
        void this.dictateText(text);
      });
      void this.deps.capture?.startDictation().catch(() => undefined);
      return;
    }
    if (!this.deps.capture || !this.deps.stt) {
      await this.say(
        this.micError
          ? 'The microphone is not available. Type your answer in the text box instead.'
          : 'Speech recognition is not set up. Type your answer in the text box instead.',
        'error',
      );
      return;
    }
    this.listening = true;
    this.addedThisRun = [];
    this.highlight = [];
    this.log('listen-start');
    play('on');
    this.emit();
    try {
      await this.deps.capture.startDictation();
    } catch {
      this.listening = false;
      this.emit();
    }
  }

  async stopListening() {
    if (!this.listening) return;
    this.listening = false;
    this.log('listen-stop');
    this.emit();
    if (this.useLive || this.deps.live?.broken) {
      this.deps.live?.stop();
      await this.deps.capture?.stopDictation().catch(() => undefined);
    } else await this.deps.capture?.stopDictation(); // submits the piece in progress
    play('off');
    await this.chain; // wait for every piece to be transcribed and appended
    await this.afterListening();
  }

  /** Say what this listening run added (or the objective answer taken), then any problems held back. */
  private async afterListening() {
    this.insertAt = undefined;
    const added = this.addedThisRun
      .map((id) => this.answer.sentences.find((s) => s.id === id))
      .filter(Boolean)
      .map((s) => sentenceText(s!));
    this.commit();
    if (this.objectiveReply !== null) {
      const r = this.objectiveReply;
      this.objectiveReply = null;
      await this.say(r);
    } else if (isObjective(this.question)) await this.say('Stopped. Nothing was recorded.');
    else await this.say(added.length ? `Stopped. You added: ${added.join(' ')}` : 'Stopped. Nothing was added.');
    if (this.deferred.length) {
      const d = this.deferred.join(' ');
      this.deferred = [];
      await this.say(d, 'error');
    }
  }

  // ---------- internal choice ----------
  /**
   * Choose which alternative of a choice ("OR") is marked (DECISIONS #47). Nothing is deleted: the other
   * alternative keeps its answer and is shown as not chosen. The choice goes into the answer record.
   */
  async chooseAlternative(index: number, heard = 'choose') {
    const qs = this.paper.questions;
    const q = qs[index];
    if (!q) return this.feedback(heard, `There is no question ${index + 1}. The paper has ${qs.length} questions.`, false);
    if (!q.choiceGroup) return this.feedback(heard, `Question ${q.number} is not a choice between questions, so there is nothing to choose. Nothing was changed.`, false);
    const others = alternativesOf(qs, q);
    const otherNums = others.map((o) => o.number).join(' or ');
    if (this.session.choices?.[q.choiceGroup] === q.id) return this.feedback(heard, `Question ${q.number} is already chosen to be marked.`, false);
    this.session.choices = { ...this.session.choices, [q.choiceGroup]: q.id };
    this.log('choose', String(q.number));
    recordChoice(this.session, q.choiceGroup, q.id, this.now());
    const keptOthers = others.filter((o) => isAnswered(o, this.session.answers[o.id])).map((o) => o.number);
    let say = `Question ${q.number} will be marked, not question ${otherNums}.`;
    if (keptOthers.length) say += ` Your answer to question ${keptOthers.join(' and ')} is kept, but will not be marked.`;
    if (!isAnswered(q, this.session.answers[q.id])) say += ` Question ${q.number} has no answer yet.`;
    say += ` To change this, say mark question ${others[0].number}.`;
    return this.feedback(heard, say, false);
  }

  // ---------- hold to talk ----------
  /** Hold to talk needs recorded clips that are transcribed (Sarvam, or the scripted recogniser in tests). */
  get canHoldToTalk() {
    return Boolean(this.deps.stt && this.deps.capture) && !this.micError;
  }
  /** Hold to talk is chosen and usable. */
  get holdToTalk() {
    return Boolean(this.session.holdToTalk) && this.canHoldToTalk;
  }
  setHoldToTalk(on: boolean) {
    this.session.holdToTalk = on;
    this.commit();
  }

  /**
   * Space down in hold-to-talk mode: record everything until Space comes up, with the same half-second
   * pre-roll as commands, so nothing in the room is picked up between answers and the first word is kept.
   */
  async holdDown() {
    if (this.holding || this.inCommand || this.session.submitted) return;
    if (!this.started) return this.begin();
    if (!this.deps.capture || !this.deps.stt) return this.startListening(); // explains why it cannot listen
    const preRollMs = this.speaking ? 0 : performance.now() - this.lastSpeechEnd;
    this.deps.tts.stop();
    this.speaking = false;
    this.holding = true;
    this.listening = true;
    this.addedThisRun = [];
    this.highlight = [];
    this.holdStartedAt = performance.now() - Math.min(500, preRollMs);
    this.log('listen-start', 'hold');
    play('on');
    this.emit();
    try {
      await this.deps.capture.startCommand({ preRollMs });
    } catch {
      this.holding = false;
      this.listening = false;
      this.emit();
      return;
    }
    this.scheduleSplit();
  }

  /** A long hold is cut every 25 s (Sarvam takes up to 30 s per request); recording carries straight on. */
  private scheduleSplit() {
    this.holdSplit = setTimeout(async () => {
      if (!this.holding || !this.deps.capture) return;
      const clip = await this.deps.capture.stopCommand();
      const ms = performance.now() - this.holdStartedAt;
      this.holdStartedAt = performance.now();
      if (this.holding) {
        await this.deps.capture.startCommand({ preRollMs: 0 }).catch(() => undefined);
        this.scheduleSplit();
      }
      if (clip) this.onPiece(clip, ms);
    }, VAD_TUNING.maxPieceMs);
  }

  /** Space up: the clip becomes a piece (saved, then transcribed), and Swarlekh says what was added. */
  async holdUp() {
    if (!this.holding) return;
    this.holding = false;
    this.settling = true;
    if (this.holdSplit) clearTimeout(this.holdSplit);
    this.holdSplit = null;
    const clip = await this.deps.capture!.stopCommand().catch(() => null);
    const ms = performance.now() - this.holdStartedAt;
    this.listening = false;
    this.log('listen-stop');
    play('off');
    this.emit();
    if (clip) this.onPiece(clip, ms);
    try {
      await this.chain;
    } finally {
      this.settling = false;
    }
    await this.afterListening();
  }

  /** Called by capture for each piece cut at a pause. Audio is saved before transcription. */
  onPiece(wav: Blob, durationMs: number, endedAt = performance.now()) {
    if (this.useLive) {
      this.deps.live!.heardSpeech(); // VAD runs alongside browser recognition only to check it works
      return;
    }
    const piece: Piece = {
      id: newId('p'),
      questionId: this.question.id,
      createdAt: this.now(),
      durationMs,
      status: 'saved',
    };
    this.session.pieces[piece.id] = piece;
    this.pending = [...this.pending, piece];
    this.commit();
    play('piece');
    this.session.metrics!.feedbackMs.push({ kind: 'tick', ms: Math.round(performance.now() - endedAt) });
    // Save first: the browser copy is awaited; one server upload attempt is awaited for up to 2 s
    // (it keeps retrying in the background if the network is down). Only then transcribe.
    const saved = this.deps.ephemeral
      ? Promise.resolve()
      : putAudio({ pieceId: piece.id, sessionId: this.session.id, blob: wav, uploaded: false }).then(() =>
          Promise.race([this.deps.sync.uploadAudio(this.session.id, piece.id, wav), new Promise((r) => setTimeout(r, 2000))]),
        );
    const job = saved.then(() => this.transcribeWithRetry(piece, wav));
    this.chain = this.chain.then(async () => {
      const text = await job;
      if (text !== null) this.appendTranscript(piece, text);
      this.session.metrics!.feedbackMs.push({ kind: 'piece', ms: Math.round(performance.now() - endedAt) });
      this.pending = this.pending.filter((p) => p.id !== piece.id);
      this.commit();
    });
    void this.chain.then(() => this.afterObjective());
  }

  /** Typed dictation (fallback) and the scripted demo use this path. */
  dictateText(text: string) {
    const piece: Piece = { id: newId('p'), questionId: this.question.id, createdAt: this.now(), durationMs: 0, status: 'done' };
    this.session.pieces[piece.id] = piece;
    this.chain = this.chain.then(() => {
      this.appendTranscript(piece, text);
      this.commit();
    });
    return this.chain.then(() => this.afterObjective());
  }

  /** After an objective answer: stop listening (that speaks the reply), or speak it now if not listening. */
  private async afterObjective() {
    if (this.objectiveReply === null || this.holding || this.settling) return; // hold to talk speaks on release
    if (this.listening) return this.stopListening();
    const r = this.objectiveReply;
    this.objectiveReply = null;
    await this.say(r);
  }

  /**
   * True or false, multiple choice, fill in the blank. The words are read by fixed rules (shared/objective.ts).
   * Nothing is recorded unless they name exactly one answer; the student is told what was heard and why.
   */
  private takeObjective(piece: Piece, q: NonNullable<Paper['questions'][number]>, raw: string) {
    const heard = raw.trim();
    piece.text = heard;
    const said = heard.replace(/[.?!।]+$/u, '');
    const ans = this.session.answers[q.id];
    const set = (patch: Partial<Answer>, label: string, reply: string) => {
      const before: Snap = { qid: q.id, answer: ans };
      const answer: Answer = { ...ans, ...patch };
      this.session.answers = { ...this.session.answers, [q.id]: answer };
      this.history.push(label, before, { qid: q.id, answer });
      this.session.pieceOrder!.push(piece.id);
      this.log('piece', `answer ${label}`);
      this.objectiveReply = reply;
    };
    const refuse = (reply: string) => {
      this.log('command-unmatched', heard);
      this.objectiveReply = reply;
    };
    if (!heard) return refuse('I did not hear an answer. Nothing was recorded.');
    switch (kindOf(q)) {
      case 'true_false': {
        const r = readTrueFalse(heard);
        if (r.ok) return set({ choice: r.value }, 'answer', `${ans.choice && ans.choice !== r.value ? 'Changed to' : 'Recorded:'} ${r.value}.`);
        return refuse(r.reason === 'both'
          ? `I heard both true and false: "${said}". Nothing was recorded. Say just true, or just false.`
          : `I heard "${said}". Nothing was recorded. Say just true, or just false.`);
      }
      case 'mcq': {
        const opts = q.options ?? [];
        const r = readMcq(heard, opts);
        const name = (i: number) => `option ${optionLetter(i)}, ${opts[i]}`;
        if (r.ok) {
          const letter = optionLetter(r.index);
          return set({ choice: letter }, 'answer', `${ans.choice && ans.choice !== letter ? 'Changed to' : 'Recorded:'} ${name(r.index)}.`);
        }
        if (r.reason === 'conflict') {
          return refuse(`You said option ${optionLetter(r.said)}, but "${opts[r.matches]}" is option ${optionLetter(r.matches)}. Nothing was recorded. Say just one option.`);
        }
        if (r.reason === 'several') return refuse(`I heard more than one option: "${said}". Nothing was recorded. Say just one option.`);
        return refuse(`I heard "${said}". Nothing was recorded. Say the option, for example option ${optionLetter(0)}.`);
      }
      case 'fill_blank': {
        const n = blankCount(q);
        const words = blankWords(heard);
        if (!words) return refuse('I did not hear an answer. Nothing was recorded.');
        const blanks = Array.from({ length: n }, (_, k) => ans.blanks?.[k] ?? '');
        const empty = blanks.findIndex((b) => !b.trim());
        // one blank: saying it again changes it; several: new words go to the chosen blank or the next empty one
        const at = n === 1 ? 0 : this.blankTarget ?? empty;
        if (at < 0) return refuse('All the blanks are filled. Nothing was changed. To change one, hold C and say blank and its number, for example blank 1.');
        blanks[at] = words;
        this.blankTarget = undefined;
        const next = blanks.findIndex((b) => !b.trim());
        const label = n > 1 ? `Blank ${at + 1}: ${words}.` : `Recorded: ${words}.`;
        const tail = next >= 0 ? ` Next, blank ${next + 1}.` : ` It now reads: ${fillSentence(q, blanks)}`;
        return set({ blanks }, 'answer', label + tail);
      }
    }
  }

  private async transcribeWithRetry(piece: Piece, wav: Blob): Promise<string | null> {
    piece.status = 'transcribing';
    this.emit();
    const pq = this.paper.questions.find((q) => q.id === piece.questionId);
    const keyterms = pq && isObjective(pq) ? [...objectiveKeyterms(pq), ...questionKeyterms(pq.text)].slice(0, 50) : questionKeyterms(pq?.text ?? '');
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await this.deps.stt!.transcribe(wav, { kind: 'dictation', language: this.language, keyterms, seconds: piece.durationMs / 1000 });
        piece.status = 'done';
        return r.text;
      } catch (e) {
        if (e instanceof KeyNotSetError) {
          piece.status = 'failed';
          this.keyMissing = true;
          this.notify(`${keyProblem((e as Error).message)} Your audio is saved.`);
          return null;
        }
        // network: keep the audio, retry with backoff; never drop the piece
        piece.status = 'failed';
        this.emit();
        if (attempt === 1) this.notify('Connection lost. Your audio is saved and will be written when the connection returns.');
        await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 10000)));
        piece.status = 'transcribing';
        if (!(e instanceof NetworkError) && attempt > 6) return null;
      }
    }
  }

  private appendTranscript(piece: Piece, raw: string) {
    const pq = this.paper.questions.find((q) => q.id === piece.questionId);
    if (pq && isObjective(pq)) return this.takeObjective(piece, pq, raw);
    const text = cleanText(raw);
    piece.text = text;
    if (!text) return;
    const ans = this.session.answers[piece.questionId];
    const before: Snap = { qid: piece.questionId, answer: ans };
    const { answer, added } = appendPiece(ans, piece.id, text, { insertAt: this.insertAt, breakKind: this.nextBreak });
    this.nextBreak = undefined;
    if (this.insertAt !== undefined) this.insertAt += added.length;
    this.session.answers = { ...this.session.answers, [piece.questionId]: answer };
    this.history.push('dictation', before, { qid: piece.questionId, answer });
    this.session.pieceOrder!.push(piece.id);
    for (const n of added) {
      const id = answer.sentences[n - 1]?.id;
      if (id && !this.addedThisRun.includes(id)) this.addedThisRun.push(id);
    }
    this.log('piece', `${wordCount(text)} words`);
  }

  /** Restore pieces whose audio was saved but whose text never arrived (refresh, crash, offline). */
  async recoverPending() {
    const stuck = Object.values(this.session.pieces).filter((p) => p.status !== 'done' && !p.text);
    for (const p of stuck) {
      const row = await getAudio(p.id);
      if (!row || !this.deps.stt) continue;
      this.pending = [...this.pending, p];
      const job = this.transcribeWithRetry(p, row.blob);
      this.chain = this.chain.then(async () => {
        const text = await job;
        if (text !== null) this.appendTranscript(p, text);
        this.pending = this.pending.filter((x) => x.id !== p.id);
        this.commit();
      });
    }
    await this.deps.sync.retryAudio(this.session.id);
    await this.chain;
  }

  // ---------- commands ----------
  async commandDown() {
    if (this.inCommand) return;
    // pre-roll only covers time since Swarlekh last spoke, so its own voice is never sent as part of a command
    const preRollMs = this.speaking ? 0 : performance.now() - this.lastSpeechEnd;
    this.deps.tts.stop();
    this.speaking = false;
    this.inCommand = true;
    this.commandDownAt = performance.now();
    this.emit();
    if (this.useLive) {
      this.deps.live!.stop();
      this.deps.live!.onBroken = () => void this.liveBroken();
      this.deps.live!.startCommand();
      return;
    }
    if (!this.deps.capture || !this.deps.stt) return;
    if (this.listening) await this.deps.capture.pauseVad(); // submits partial dictation
    try {
      await this.deps.capture.startCommand({ preRollMs });
    } catch {
      this.inCommand = false;
      this.emit();
    }
  }

  async commandUp() {
    if (!this.inCommand) return;
    this.commandReleasedAt = performance.now();
    if (this.useLive) {
      const text = await this.deps.live!.stopCommand();
      this.inCommand = false;
      await this.runCommandText(text);
      if (this.listening && this.useLive) this.deps.live!.start(this.language, (t) => { play('piece'); void this.dictateText(t); });
      return;
    }
    const clip = this.deps.capture ? await this.deps.capture.stopCommand() : null;
    if (!clip || !this.deps.stt) {
      this.inCommand = false;
      this.emit();
      if (!this.deps.stt) await this.say('Speech recognition is not set up. Type the command in the command box.', 'error');
      else await this.say('I did not hear a command.');
      return;
    }
    let text = '';
    try {
      // Hindi sessions send commands as Hindi: Hindi and English commands both come back usable (DECISIONS #39)
      const hi = this.language === 'hi-IN';
      const r = await this.deps.stt.transcribe(clip, { kind: 'command', language: hi ? 'hi-IN' : 'en-IN', keyterms: hi ? COMMAND_KEYTERMS_HI : COMMAND_KEYTERMS, seconds: (performance.now() - this.commandDownAt) / 1000 });
      text = r.text;
    } catch (e) {
      this.inCommand = false;
      this.emit();
      await this.say(
        e instanceof KeyNotSetError ? keyProblem(e.message) : 'I could not reach speech recognition. Try again.',
        'error',
      );
      return;
    }
    this.inCommand = false;
    await this.runCommandText(text);
  }

  private async liveBroken() {
    this.listening = false;
    await this.deps.capture?.stopDictation().catch(() => undefined);
    this.inCommand = false;
    this.emit();
    await this.say("This browser's speech recognition is not working here. Type your answer in the text box instead.", 'error');
  }

  /** Execute a command from recognised or typed text. */
  async runCommandText(text: string) {
    await this.chain; // edits apply after pending dictation lands
    const heard = text.trim();

    if (this.pendingReplace) {
      const tokens = normalise(heard);
      if (tokens.some((t) => t === 'cancel' || t === 'no' || t === 'नहीं' || t === 'रद्द')) {
        this.pendingReplace = null;
        return this.feedback(heard, 'Cancelled. Nothing changed.', false);
      }
      const n = tokens.map((_, i) => readNumber(tokens, i)).find(Boolean);
      if (n) {
        const { from, to } = this.pendingReplace;
        this.pendingReplace = null;
        return this.edit(heard, 'replace', () => withReadBack(replaceText(this.answer, from, to, n.value)));
      }
    }

    const m = matchCommand(heard);
    if (!m.ok) {
      this.log('command-unmatched', heard);
      this.commit();
      const said = heard
        ? `I heard "${heard.replace(/[.?!।]+$/, '')}". I did not change anything. Say help for the list of commands.`
        : 'I did not hear a command.';
      return this.feedback(heard, said, false);
    }
    this.log('command', m.intent.type);
    return this.execute(m.intent, heard);
  }

  private async feedback(heard: string, said: string, undoable: boolean) {
    this.lastCommand = { heard, said, undoable };
    this.commit();
    await this.say(said);
  }

  private async edit(heard: string, label: string, fn: () => { answer: Answer; say: string; changed: boolean; needsChoice?: unknown }) {
    const before: Snap = { qid: this.question.id, answer: this.answer };
    const r = fn();
    if (r.changed) {
      const old = new Map(this.answer.sentences.map((x) => [x.id, sentenceText(x)]));
      this.highlight = r.answer.sentences.filter((x) => old.get(x.id) !== sentenceText(x)).map((x) => x.id);
      this.session.answers = { ...this.session.answers, [this.question.id]: r.answer };
      this.history.push(label, before, { qid: this.question.id, answer: r.answer });
      this.log('edit', label);
    }
    return this.feedback(heard, r.say, r.changed);
  }

  /** " in question 2" when an undo/redo changes a question other than the one open. */
  private elsewhere(qid: string) {
    if (qid === this.question.id) return '';
    const q = this.paper.questions.find((x) => x.id === qid);
    return q ? ` in question ${q.number}` : '';
  }

  private wordLevelAllowed() {
    return this.language === 'en-IN';
  }
  /** Replace matches whole words, which works for Latin and Devanagari script (tested in English and Hindi). */
  private replaceAllowed() {
    return this.language === 'en-IN' || this.language === 'hi-IN';
  }

  async execute(intent: Intent, heard: string = intent.type) {
    const a = this.answer;
    const S = a.sentences;
    const read = (n: number) => (n >= 1 && n <= S.length ? `Sentence ${n}. ${sentenceText(S[n - 1])}` : noSuchSentence(a, n));

    if (this.pendingSubmit && intent.type !== 'confirm' && intent.type !== 'cancel') this.pendingSubmit = false;

    if (isObjective(this.question)) {
      const r = this.objectiveCommand(intent, heard);
      if (r) return r;
    }

    switch (intent.type) {
      case 'scratch': {
        const order = this.session.pieceOrder!;
        for (let i = order.length - 1; i >= 0; i--) {
          const pid = order[i];
          const qid = this.session.pieces[pid]?.questionId;
          if (qid !== this.question.id) continue;
          const r = removePiece(a, pid);
          if (!r.removedText) continue;
          return this.edit(heard, 'scratch', () => ({ answer: r.answer, changed: true, say: `Scratched: ${r.removedText}` }));
        }
        return this.feedback(heard, 'There is nothing to scratch.', false);
      }
      case 'delete_sentence':
        return this.edit(heard, 'delete', () => deleteSentence(a, intent.n));
      case 'delete_last':
        return S.length
          ? this.edit(heard, 'delete', () => deleteSentence(a, S.length))
          : this.feedback(heard, 'The answer is empty.', false);
      case 'replace': {
        if (!this.replaceAllowed()) return this.feedback(heard, 'Replace works in English and Hindi answers only for now.', false);
        const r = replaceText(a, intent.from, intent.to);
        if (r.needsChoice) this.pendingReplace = { from: intent.from, to: intent.to };
        return this.edit(heard, 'replace', () => withReadBack(r));
      }
      case 'undo': {
        const e = this.history.undo();
        if (!e) return this.feedback(heard, 'Nothing to undo.', false);
        this.session.answers = { ...this.session.answers, [e.before.qid]: e.before.answer };
        return this.feedback(heard, `Undid ${e.label}${this.elsewhere(e.before.qid)}.`, false);
      }
      case 'redo': {
        const e = this.history.redo();
        if (!e) return this.feedback(heard, 'Nothing to redo.', false);
        this.session.answers = { ...this.session.answers, [e.after.qid]: e.after.answer };
        return this.feedback(heard, `Redid ${e.label}${this.elsewhere(e.after.qid)}.`, false);
      }
      case 'read_sentence':
        this.highlight = S[intent.n - 1] ? [S[intent.n - 1].id] : [];
        return this.feedback(heard, read(intent.n), false);
      case 'read_last':
        this.highlight = S.length ? [S[S.length - 1].id] : [];
        return this.feedback(heard, S.length ? read(S.length) : 'The answer is empty.', false);
      case 'read_from':
        return this.feedback(
          heard,
          intent.n >= 1 && intent.n <= S.length ? S.slice(intent.n - 1).map((s, i) => `${intent.n + i}. ${sentenceText(s)}`).join(' ') : noSuchSentence(a, intent.n),
          false,
        );
      case 'read_answer':
        return this.feedback(
          heard,
          S.length ? `${S.length} sentence${S.length === 1 ? '' : 's'}. ` + S.map((s, i) => `${i + 1}. ${sentenceText(s)}`).join(' ') : 'The answer is empty.',
          false,
        );
      case 'read_back': {
        const last = [...this.session.pieceOrder!].reverse().map((id) => this.session.pieces[id]).find((p) => p?.questionId === this.question.id && p.text);
        return this.feedback(heard, last?.text ? `Last piece: ${last.text}` : 'Nothing has been captured yet.', false);
      }
      case 'spell': {
        if (!this.wordLevelAllowed()) return this.feedback(heard, 'Spell works in English answers only for now.', false);
        const w = closestWord(intent.word, S.map(sentenceText).join(' ')) ?? intent.word;
        return this.feedback(heard, `${w}: ${[...w].join(', ')}.`, false);
      }
      case 'add_after': {
        if (intent.n < 0 || intent.n > S.length) return this.feedback(heard, noSuchSentence(a, intent.n), false);
        this.insertAt = intent.n;
        return this.feedback(heard, `New dictation will go after sentence ${intent.n}. Press Space to dictate.`, false);
      }
      case 'new_paragraph':
        this.nextBreak = 'paragraph';
        return this.feedback(heard, 'New paragraph.', false);
      case 'new_point':
        this.nextBreak = 'point';
        return this.feedback(heard, 'New point.', false);
      case 'next_question':
      case 'prev_question':
      case 'goto_question': {
        const n = this.paper.questions.length;
        const target =
          intent.type === 'next_question' ? this.session.currentQuestion + 1 :
          intent.type === 'prev_question' ? this.session.currentQuestion - 1 : intent.n - 1;
        if (target < 0 || target >= n) {
          return this.feedback(heard, intent.type === 'next_question' ? 'This is the last question.' : intent.type === 'prev_question' ? 'This is the first question.' : `There is no question ${target + 1}. The paper has ${n} questions.`, false);
        }
        if (this.listening) await this.stopListening();
        this.session.currentQuestion = target;
        this.insertAt = undefined;
        this.blankTarget = undefined;
        this.log('nav', String(target + 1));
        return this.feedback(heard, this.describeQuestion(target), false);
      }
      case 'repeat_question':
        return this.feedback(heard, this.describeQuestion(this.session.currentQuestion), false);
      case 'time_left':
        return this.feedback(heard, formatTimeLeft(this.timeLeftMs), false);
      case 'word_count': {
        const w = answerWords(a);
        const lim = this.question.wordLimit ? ` The limit is about ${this.question.wordLimit}.` : '';
        return this.feedback(heard, `${w} word${w === 1 ? '' : 's'} in this answer.${lim}`, false);
      }
      case 'unanswered': {
        // a choice between alternatives counts once: "question 5 or 6"
        const un = unansweredUnits(this.paper.questions, this.session.answers);
        return this.feedback(heard, un.length ? `Unanswered: question${un.length > 1 ? 's' : ''} ${un.join(', ')}.` : 'All questions have an answer.', false);
      }
      case 'submit': {
        if (this.listening) await this.stopListening();
        const qs = this.paper.questions;
        const total = units(qs).length;
        const done = unitsAnswered(qs, this.session.answers);
        const words = qs.reduce((t, q) => t + answerWords(this.session.answers[q.id]), 0);
        const problems = choiceProblems(qs, this.session.answers, this.session.choices);
        this.pendingSubmit = true;
        return this.feedback(
          heard,
          `You answered ${done} of ${total} questions, ${words} words in total.${problems.length ? ` ${problems.join(' ')}` : ''} Say confirm to submit, or cancel to keep writing.`,
          false,
        );
      }
      case 'choose_question':
        return this.chooseAlternative(intent.n === undefined ? this.session.currentQuestion : intent.n - 1, heard);
      case 'confirm':
        if (!this.pendingSubmit) return this.feedback(heard, 'There is nothing to confirm.', false);
        this.pendingSubmit = false;
        this.session.submitted = true;
        this.log('submit');
        recordSubmit(this.session, this.paper, this.now());
        return this.feedback(heard, 'Submitted. Your answers are saved. You can stop now.', false);
      case 'cancel':
        if (this.pendingReplace) this.pendingReplace = null;
        if (this.pendingSubmit) this.pendingSubmit = false;
        return this.feedback(heard, 'Cancelled.', false);
      case 'help':
        return this.feedback(heard, /[\u0900-\u097F]/.test(heard) ? HELP_HI : heard.toLowerCase().includes('what') ? HELP_FULL.join(' ') : HELP_SHORT, false);
      case 'stop':
        this.stopSpeech();
        return;
      case 'speech_faster':
        return this.changeRate(1, heard);
      case 'speech_slower':
        return this.changeRate(-1, heard);
      case 'speech_normal':
        return this.changeRate(0, heard);
    }
  }

  /** Commands that mean something different on an objective question. Null: handle as usual. */
  private objectiveCommand(intent: Intent, heard: string) {
    const q = this.question;
    const a = this.answer;
    const kind = kindOf(q);
    const what = kind === 'true_false' ? 'a true or false question' : kind === 'mcq' ? 'a multiple choice question' : 'a fill in the blank question';
    const current = () => answerText(q, a);
    switch (intent.type) {
      case 'read_answer':
      case 'read_back':
      case 'read_last':
      case 'read_sentence':
      case 'read_from': {
        const t = current();
        return this.feedback(heard, t ? `Your answer: ${t}` : `Not answered yet. This is ${what}.`, false);
      }
      case 'scratch':
      case 'delete_last':
      case 'delete_sentence': {
        if (!isAnswered(q, a)) return this.feedback(heard, 'There is no answer to remove.', false);
        let next: Answer;
        let removed: string;
        if (kind === 'fill_blank') {
          const blanks = [...(a.blanks ?? [])];
          const last = blanks.map((b, k) => (b?.trim() ? k : -1)).filter((k) => k >= 0).pop()!;
          removed = `blank ${last + 1}, ${blanks[last]}`;
          blanks[last] = '';
          next = { ...a, blanks };
        } else {
          removed = current()!;
          next = { ...a, choice: undefined };
        }
        return this.edit(heard, 'scratch', () => ({ answer: next, changed: true, say: `Removed: ${removed}. Say undo to bring it back.` }));
      }
      case 'goto_blank': {
        if (kind !== 'fill_blank') return this.feedback(heard, `This is ${what}. There are no blanks.`, false);
        const n = blankCount(q);
        if (intent.n < 1 || intent.n > n) return this.feedback(heard, `There is no blank ${intent.n}. This question has ${n} blank${n === 1 ? '' : 's'}.`, false);
        this.blankTarget = intent.n - 1;
        return this.feedback(heard, `Blank ${intent.n}. Press Space and say the words.`, false);
      }
      case 'replace':
      case 'spell':
      case 'add_after':
      case 'new_paragraph':
      case 'new_point':
        return this.feedback(heard, `That works in written answers. This is ${what}. To change your answer, press Space and say the new one.`, false);
      case 'word_count':
        return this.feedback(heard, `This is ${what}. ${current() ? `Your answer: ${current()}` : 'Not answered yet.'}`, false);
      default:
        return null;
    }
  }

  /** Choose an answer directly (the on-screen buttons for true or false and multiple choice). */
  async choose(value: string) {
    const piece: Piece = { id: newId('p'), questionId: this.question.id, createdAt: this.now(), durationMs: 0, status: 'done' };
    this.session.pieces[piece.id] = piece;
    const q = this.question;
    const said = kindOf(q) === 'mcq' ? `option ${value}` : value;
    this.chain = this.chain.then(() => {
      this.appendTranscript(piece, said);
      this.commit();
    });
    return this.chain.then(() => this.afterObjective());
  }

  async undoLast() {
    return this.execute({ type: 'undo' }, 'Undo button');
  }
  async help() {
    return this.feedback('help', HELP_SHORT, false);
  }
  repeatLastSpoken() {
    return this.lastSpoken;
  }
}

/** After a replace, read the changed sentence so a misheard new word is caught at once. */
function withReadBack(r: ReturnType<typeof replaceText>) {
  const m = r.changed && r.say.match(/in sentence (\d+)\.$/);
  if (!m) return r;
  const n = Number(m[1]);
  return { ...r, say: `${r.say} It now reads: ${sentenceText(r.answer.sentences[n - 1])}` };
}

function closestWord(target: string, text: string): string | null {
  const t = target.toLowerCase();
  let best: string | null = null;
  let bestD = 3;
  for (const w of text.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean)) {
    const d = lev(w.toLowerCase(), t);
    if (d < bestD) (bestD = d), (best = w);
  }
  return best;
}
function lev(a: string, b: string) {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let p = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = t;
    }
  }
  return d[b.length];
}

/** What to say when Sarvam cannot be used, by reason code from the server. */
export function keyProblem(code: string): string {
  switch (code) {
    case 'key_rejected':
      return 'Sarvam rejected the key saved in this browser. Check it on the Speech key page.';
    case 'own_key_empty':
      return 'The Sarvam account for your key has no credits left.';
    case 'creator_exhausted':
      return 'The free speech credits for this demo are used up. Add your own Sarvam key on the Speech key page, or type instead.';
    default:
      return 'Speech recognition key is not set. Type your answer instead.';
  }
}

export function formatTimeLeft(ms: number | null) {
  if (ms === null) return 'The timer has not started.';
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  if (ms === 0) return 'Time is up.';
  return m ? `${m} minute${m === 1 ? '' : 's'}${s ? ` ${s} seconds` : ''} left.` : `${s} seconds left.`;
}
