// The writing engine: state machine, command execution, persistence hooks. No React in here,
// so tests and the scripted demo can drive it directly.
import type { Answer, LanguageCode, Paper, Piece, SessionState } from '../../../shared/types';
import { cleanText, wordCount } from '../../../shared/cleanup';
import { matchCommand, COMMAND_KEYTERMS, COMMAND_KEYTERMS_HI, SAY_COMMAND, normalise, type Intent } from '../../../shared/commands';
import { readNumber } from '../../../shared/numbers';
import { questionKeyterms } from '../../../shared/keyterms';
import { HELP_SHORT, HELP_FULL, HELP_HI } from '../../../shared/phrases';
import { describeQuestion } from '../../../shared/describe';
export { HELP_FULL };
import {
  appendPiece, removePiece, deleteSentence, replaceText, appendToSentence, sentenceText, answerWords, noSuchSentence, newId, History,
} from '../../../shared/document';
import { ClipError, KeyNotSetError, NetworkError, type SttProvider } from '../speech/stt';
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
  /** Waits for dictation still being written down, in ms (tests shorten them). */
  waits?: { read: number; edit: number; landing: number };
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
  /**
   * "Add after sentence N": where new dictation goes, kept as sentence ids (the anchor, then each sentence
   * inserted since), so a scratch, delete or undo in between never shifts it. Null anchor: before sentence 1.
   */
  private insertChain: (string | null)[] | undefined;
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
  /** Each say() takes a number; only the latest one may end the speaking state (two replies in a row). */
  private sayGen = 0;
  /** Pieces being transcribed now, so a reconnect never starts a second transcription of the same audio. */
  private inFlight = new Set<string>();
  /** Hold to talk: C was pressed while Space was held; the hold resumes when the command is done. */
  private holdSuspended = false;
  /** The last change was a choice between questions (choices are not in the undo history). */
  private lastChoice: { chosen: number; others: number[] } | null = null;
  /** Fill in the blank: the blank each question's latest answer went into, so "scratch that" removes that one. */
  private lastBlank: Record<string, number> = {};
  /** The start of the command being given (commandUp waits for it, so a quick tap is never left recording). */
  private commandStart: Promise<void> | null = null;
  /** A stop in progress (waiting for the last words, then saying what was added). Commands wait for it. */
  private stopping: Promise<void> | null = null;
  /** The scripted demo was stopped: nothing more is spoken. */
  private halted = false;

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
  private get waits() {
    return this.deps.waits ?? { read: READ_WAIT_MS, edit: EDIT_WAIT_MS, landing: LANDING_WAIT_MS };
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
    if (this.halted) return;
    if (this.holding || this.inCommand) {
      // the student is recording (hold to talk, or a command), so anything spoken now would talk over them and be
      // recorded too; it is shown at once and spoken when Space is released or after the command's reply
      this.captions = [...this.captions.slice(-5), { id: ++this.captionId, text, kind }];
      if (!this.deferred.includes(text)) this.deferred.push(text);
      this.emit();
      return;
    }
    const my = ++this.sayGen;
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
    // never hear ourselves: the voice detector is paused, and so is the browser's own recognition (no key)
    const pausedLive = this.useLive && this.listening && !this.inCommand;
    if (pausedLive) this.deps.live!.stop();
    await this.deps.capture?.pauseVad();
    try {
      await this.deps.tts.speak(text, this.speechLang(text), this.rate, onStart);
    } finally {
      // a newer reply has started (it stopped this one): it owns the speaking state and resumes listening itself
      if (my === this.sayGen) {
        this.speaking = false;
        this.lastSpeechEnd = performance.now();
        this.log('speak-end');
        if (this.listening && !this.inCommand && !this.holding) {
          await this.deps.capture?.resumeVad();
          if (pausedLive && this.useLive) this.startLive();
        }
        this.emit();
      }
    }
  }
  /** Browser recognition (no key): start or restart it for dictation. */
  private startLive() {
    this.deps.live!.onBroken = () => void this.liveBroken();
    this.deps.live!.start(this.language, (text) => {
      play('piece');
      void this.dictateText(text);
    });
  }
  private speechLang(text: string): LanguageCode {
    // read Devanagari etc. with the answer language voice; fixed English prompts in English
    return /[^\u0000-\u024F\u2000-\u206F]/.test(text) ? this.language : 'en-IN';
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

  /** The scripted demo was stopped: end listening and any command at once, silently (nothing is spoken or added). */
  halt() {
    this.halted = true;
    this.listening = false;
    this.inCommand = false;
    this.holding = false;
    this.deferred = [];
    this.objectiveReply = null;
    void this.deps.capture?.stopDictation().catch(() => undefined);
    this.stopSpeech(); // emits: the status shows idle and the recording pulse stops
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
    if (left === 0 && !this.session.submitted && !this.inCommand && !this.session.announced!.includes('end')) {
      this.session.announced!.push('end');
      void this.timeUp();
      return;
    }
    const total = (this.paper.durationMin + this.paper.extraTimeMin) * 60000;
    const marks: [string, number, string][] = [
      ['half', total / 2, 'Half the time is left.'],
      ['10', 10 * 60000, '10 minutes left.'],
      ['5', 5 * 60000, '5 minutes left.'],
      ['1', 60000, '1 minute left.'],
    ];
    // Speaking pauses recognition, so while listening an announcement waits for a gap in the student's speech.
    const busy = this.speaking || this.inCommand || this.holding || (this.listening && this.deps.capture?.userSpeaking?.());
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

  /**
   * Time is up: told at once, even mid-dictation (listening stops first, so nothing is lost). Writing is not
   * locked, because the supervisor decides when papers are collected; the moment goes in the log, so the sheet
   * can show what changed after it.
   */
  private async timeUp() {
    this.log('time-up');
    this.commit();
    if (this.holding) await this.holdUp();
    else if (this.listening) await this.stopListening();
    await this.say('Time is up. Your answers are saved. To hand in your paper, hold C and say submit.');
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
    if (this.listening) return;
    if (this.session.submitted) return void this.submittedReply('Start listening');
    if (!this.started) this.started = true, this.startTicker(), (this.session.startedAt ??= this.now());
    this.stopSpeech();
    if (this.useLive) {
      this.listening = true;
      this.addedThisRun = [];
      this.log('listen-start');
      play('on');
      this.emit();
      this.startLive();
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
      await this.cannotListen();
    }
  }
  /** Recording could not start for a reason other than microphone permission (which capture reports itself). */
  private async cannotListen() {
    if (this.micError) return;
    play('error');
    await this.say('Listening could not start. Try again, or type your answer in the text box.', 'error');
  }

  async stopListening() {
    if (!this.listening) return;
    return this.trackStop(this.endListening());
  }
  /** Commands given while a stop is still landing wait for it, so its summary is heard in full, first. */
  private async trackStop(p: Promise<void>) {
    this.stopping = p;
    try {
      await p;
    } finally {
      if (this.stopping === p) this.stopping = null;
    }
  }
  private async endListening() {
    this.listening = false;
    this.log('listen-stop');
    this.emit();
    if (this.useLive || this.deps.live?.broken) {
      this.deps.live?.stop();
      await this.deps.capture?.stopDictation().catch(() => undefined);
    } else await this.deps.capture?.stopDictation(); // submits the piece in progress
    play('off');
    const qid = this.question.id; // a command may move to another question while the pieces land
    // wait for the pieces to be transcribed and appended, but not forever: during an outage they keep retrying
    const landed = await this.settled(this.waits.landing);
    await this.afterListening(landed, qid);
  }

  /** True once every captured piece has been appended; false if that takes longer than `ms`. */
  private settled(ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<boolean>((r) => (timer = setTimeout(() => r(false), ms)));
    return Promise.race([this.chain.then(() => true), late]).finally(() => clearTimeout(timer));
  }

  /**
   * Commands act on the answer as dictated so far, so they wait for pieces still being written down
   * (X pressed straight after speaking must scratch that speech, not the sentence before it). A command that
   * only reads or moves waits briefly; one that changes the answer waits longer, and if the pieces are still
   * not in (an outage), it changes nothing and says why, instead of acting on the wrong text or going silent.
   */
  private async ready(intent: Intent, heard: string): Promise<boolean> {
    const changes = WAITS_FOR_DICTATION.has(intent.type);
    if (!changes && !READS_DICTATION.has(intent.type)) return true; // stop, speed, help, time: at once
    // speech the voice detector has not cut yet (it waits for a short silence) becomes a piece now, so X pressed
    // straight after speaking acts on those words; the reply's say() resumes listening afterwards
    if (this.listening && !this.useLive && !this.holding && !this.inCommand) await this.deps.capture?.pauseVad();
    if (await this.settled(this.waits.read)) return true;
    if (!changes) return true;
    await this.say('Still writing down your last words.');
    if (await this.settled(this.waits.edit)) return true;
    await this.feedback(
      heard,
      intent.type === 'confirm'
        ? 'Some of your words are still being written down, so the paper is not submitted yet. Your audio is saved. Say submit again in a moment.'
        : 'Your last words are still being written down, so nothing was changed. Your audio is saved. Try again in a moment.',
      false,
    );
    return false;
  }

  /**
   * Say what this listening run added (or the objective answer taken), then any problems held back. `qid` is the
   * question listened on: if a command has moved to another question meanwhile, the summary is still about the
   * right answer, and it is shown rather than spoken, so it never talks over the new question.
   */
  private async afterListening(landed = true, qid = this.question.id) {
    // late pieces keep their "add after" place; it is dropped once everything has landed
    if (landed) this.insertChain = undefined;
    const q = this.paper.questions.find((x) => x.id === qid) ?? this.question;
    const ans = this.session.answers[q.id];
    const added = this.addedThisRun
      .map((id) => ans.sentences.find((s) => s.id === id))
      .filter(Boolean)
      .map((s) => sentenceText(s!));
    this.commit();
    let summary: string;
    if (this.objectiveReply !== null) {
      summary = this.objectiveReply;
      this.objectiveReply = null;
    } else if (isObjective(q)) summary = 'Stopped. Nothing was recorded.';
    else summary = added.length ? `Stopped. You added: ${added.join(' ')}` : 'Stopped. Nothing was added.';
    if (!landed) this.deferred.unshift('Some of your words are still being written down. Your audio is saved, and they will be added when they arrive.');
    if (q.id !== this.question.id) {
      // moved on while the words landed: shown, not spoken over the new question; problems are kept, named by
      // question, and spoken after the move's reply
      summary = `Question ${q.number}: ${summary}`;
      this.caption(summary);
      this.deferred = this.deferred.map((d) => (d.startsWith('Question ') ? d : `Question ${q.number}: ${d}`));
      return;
    }
    await this.say(summary);
    if (q.id !== this.question.id) return; // moved while the summary was spoken
    await this.flushDeferred();
  }
  /** Speak the problems held back while the student was recording. */
  private async flushDeferred() {
    if (!this.deferred.length || this.listening || this.holding || this.inCommand) return;
    const d = this.deferred.join(' ');
    this.deferred = [];
    await this.say(d, 'error');
  }
  /** Show a line in the captions without speaking it. */
  private caption(text: string, kind: Caption['kind'] = 'say') {
    this.captions = [...this.captions.slice(-5), { id: ++this.captionId, text, kind }];
    this.emit();
  }

  // ---------- internal choice ----------
  /**
   * Choose which alternative of a choice ("OR") is marked (DECISIONS #47). Nothing is deleted: the other
   * alternative keeps its answer and is shown as not chosen. The choice goes into the answer record.
   */
  async chooseAlternative(index: number, heard = 'choose') {
    const qs = this.paper.questions;
    const q = qs[index];
    if (this.session.submitted) return this.submittedReply(heard);
    if (!q) return this.feedback(heard, `There is no question ${index + 1}. The paper has ${qs.length} questions.`, false);
    if (!q.choiceGroup) return this.feedback(heard, `Question ${q.number} is not a choice between questions, so there is nothing to choose. Nothing was changed.`, false);
    const others = alternativesOf(qs, q);
    const otherNums = others.map((o) => o.number).join(' or ');
    if (this.session.choices?.[q.choiceGroup] === q.id) return this.feedback(heard, `Question ${q.number} is already chosen to be marked.`, false);
    this.session.choices = { ...this.session.choices, [q.choiceGroup]: q.id };
    this.log('choose', String(q.number));
    recordChoice(this.session, q.choiceGroup, q.id, this.now());
    this.lastChoice = { chosen: q.number, others: others.map((o) => o.number) };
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
    if (this.holding || this.inCommand) return;
    if (this.session.submitted) return void this.submittedReply('Hold to talk');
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
      await this.cannotListen();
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
    if (!this.holding) {
      this.holdSuspended = false; // Space let go during a command: do not resume recording after it
      return;
    }
    return this.trackStop(this.endHold());
  }
  private async endHold() {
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
    const qid = this.question.id;
    let landed = true;
    try {
      landed = await this.settled(this.waits.landing);
    } finally {
      this.settling = false;
    }
    await this.afterListening(landed, qid);
  }

  /** Called by capture for each piece cut at a pause. Audio is saved before transcription. */
  onPiece(wav: Blob, durationMs: number, endedAt = performance.now()) {
    if (this.useLive) {
      this.deps.live!.heardSpeech(); // VAD runs alongside browser recognition only to check it works
      return;
    }
    if (this.session.submitted) return; // nothing is added after submitting (listening stops first)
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
    this.inFlight.add(piece.id);
    const job = saved.then(() => this.transcribeWithRetry(piece, wav));
    this.chain = this.chain.then(async () => {
      const text = await job;
      this.inFlight.delete(piece.id);
      if (text !== null) this.appendTranscript(piece, text);
      this.session.metrics!.feedbackMs.push({ kind: 'piece', ms: Math.round(performance.now() - endedAt) });
      this.pending = this.pending.filter((p) => p.id !== piece.id);
      this.commit();
    });
    void this.chain.then(() => this.afterObjective());
  }

  /** Typed dictation (fallback) and the scripted demo use this path. */
  dictateText(text: string) {
    if (this.session.submitted) return this.submittedReply('typed answer');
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
    // hold to talk speaks on release; during a command it is spoken just before the command's reply
    if (this.objectiveReply === null || this.holding || this.settling || this.inCommand) return;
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
      this.log('answer', `question ${q.number}: ${answerText(q, answer)}`);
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
        if (r.ok) return set({ choice: r.value, pieceId: piece.id }, 'answer', `${ans.choice && ans.choice !== r.value ? 'Changed to' : 'Recorded:'} ${r.value}.`);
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
          return set({ choice: letter, pieceId: piece.id }, 'answer', `${ans.choice && ans.choice !== letter ? 'Changed to' : 'Recorded:'} ${name(r.index)}.`);
        }
        if (r.reason === 'conflict') {
          return refuse(`You said option ${optionLetter(r.said)}, but "${opts[r.matches]}" is option ${optionLetter(r.matches)}. Nothing was recorded. Say just one option.`);
        }
        if (r.reason === 'several') return refuse(`I heard more than one option: "${said}". Nothing was recorded. Say just one option.`);
        if (r.reason === 'negated') return refuse(`I heard "${said}", which says what the answer is not. Nothing was recorded. Say just the option you choose.`);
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
        this.lastBlank[q.id] = at;
        const next = blanks.findIndex((b) => !b.trim());
        const label = n > 1 ? `Blank ${at + 1}: ${words}.` : `Recorded: ${words}.`;
        const tail = next >= 0 ? ` Next, blank ${next + 1}.` : ` It now reads: ${fillSentence(q, blanks)}`;
        const blankPieces = Array.from({ length: n }, (_, k) => ans.blankPieces?.[k] ?? '');
        blankPieces[at] = piece.id;
        return set({ blanks, blankPieces }, 'answer', label + tail);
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
        piece.status = 'failed';
        // recognition refused this clip (or kept failing for a reason other than the network): retrying the
        // same audio cannot help, so stop, keep the audio for the supervisor, and say so
        if ((e instanceof ClipError && attempt >= 1) || (!(e instanceof NetworkError) && !(e instanceof ClipError) && attempt > 6)) {
          piece.gaveUp = true;
          this.log('piece-failed', `${Math.round(piece.durationMs / 1000)} s of audio`);
          this.commit();
          this.notify('One part of your answer could not be written down. Its audio is saved for the supervisor. Please say it again.');
          return null;
        }
        // network: keep the audio, retry with backoff; never drop the piece
        this.emit();
        if (attempt === 1 && !(e instanceof ClipError)) this.notify('Connection lost. Your audio is saved and will be written when the connection returns.');
        await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** attempt, 10000)));
        piece.status = 'transcribing';
      }
    }
  }

  private appendTranscript(piece: Piece, raw: string) {
    if (this.session.pieceOrder!.includes(piece.id)) return; // already appended (a second transcription of the same audio)
    const pq = this.paper.questions.find((q) => q.id === piece.questionId);
    if (pq && isObjective(pq)) {
      this.lastChoice = null;
      return this.takeObjective(piece, pq, raw);
    }
    const text = cleanText(raw);
    piece.text = text;
    if (!text) return; // noise: nothing changes, so a waiting replace still applies
    this.pendingReplace = null; // new words: a replace still waiting for its sentence number no longer applies
    this.lastChoice = null;
    const ans = this.session.answers[piece.questionId];
    const before: Snap = { qid: piece.questionId, answer: ans };
    const insertAt = piece.questionId === this.question.id ? this.insertIndex(ans) : undefined;
    const { answer, added } = appendPiece(ans, piece.id, text, { insertAt, breakKind: this.nextBreak });
    this.nextBreak = undefined;
    if (insertAt !== undefined) this.insertChain!.push(...added.map((n) => answer.sentences[n - 1].id));
    this.session.answers = { ...this.session.answers, [piece.questionId]: answer };
    this.history.push('dictation', before, { qid: piece.questionId, answer });
    this.session.pieceOrder!.push(piece.id);
    for (const n of added) {
      const id = answer.sentences[n - 1]?.id;
      if (id && !this.addedThisRun.includes(id)) this.addedThisRun.push(id);
    }
    this.log('piece', `${wordCount(text)} words`);
  }

  /**
   * Where "add after sentence N" puts the next words: after the latest sentence of the insert chain that is still
   * in the answer (the anchor, or a sentence inserted since). If they are all gone, at the end.
   */
  private insertIndex(ans: Answer): number | undefined {
    if (!this.insertChain) return undefined;
    for (let i = this.insertChain.length - 1; i >= 0; i--) {
      const id = this.insertChain[i];
      if (id === null) return 0;
      const k = ans.sentences.findIndex((s) => s.id === id);
      if (k >= 0) return k + 1;
    }
    return undefined;
  }

  /** Restore pieces whose audio was saved but whose text never arrived (refresh, crash, offline). */
  async recoverPending() {
    const stuck = Object.values(this.session.pieces).filter((p) => p.status !== 'done' && !p.text && !p.gaveUp && !this.inFlight.has(p.id));
    for (const p of stuck) {
      if (this.inFlight.has(p.id)) continue; // picked up while an earlier one was loading
      const row = await getAudio(p.id);
      if (!row || !this.deps.stt) continue;
      this.inFlight.add(p.id);
      this.pending = [...this.pending, p];
      const job = this.transcribeWithRetry(p, row.blob);
      this.chain = this.chain.then(async () => {
        const text = await job;
        this.inFlight.delete(p.id);
        if (text !== null) this.appendTranscript(p, text);
        this.pending = this.pending.filter((x) => x.id !== p.id);
        this.commit();
      });
    }
    await this.deps.sync.retryAudio(this.session.id);
    await this.settled(this.waits.landing);
  }

  // ---------- commands ----------
  async commandDown() {
    if (this.inCommand) return;
    const fromHold = this.holding;
    // pre-roll only covers time since Swarlekh last spoke, so its own voice is never sent as part of a command
    // (nor the student's dictation, when C is pressed in the middle of a hold)
    const preRollMs = this.speaking || fromHold ? 0 : performance.now() - this.lastSpeechEnd;
    this.deps.tts.stop();
    this.speaking = false;
    // in command mode at once, before anything is awaited: a quick tap's release (commandUp) always finds it
    this.inCommand = true;
    this.commandDownAt = performance.now();
    this.emit();
    this.commandStart = this.startCommandRecording(fromHold, preRollMs);
    await this.commandStart;
  }
  private async startCommandRecording(fromHold: boolean, preRollMs: number) {
    if (fromHold) await this.suspendHold();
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
      if (!this.micError) {
        play('error');
        await this.say('The command could not be recorded. Try again.', 'error');
      }
    }
  }

  /**
   * Hold to talk, C pressed while Space is still held: the words so far become a piece (one shared recorder
   * cannot take a command and dictation at once, and they must not be lost), then the command runs. If Space
   * is still held when the command is done, recording carries on.
   */
  private async suspendHold() {
    this.holding = false;
    this.holdSuspended = true;
    if (this.holdSplit) clearTimeout(this.holdSplit);
    this.holdSplit = null;
    const clip = await this.deps.capture?.stopCommand().catch(() => null);
    const ms = performance.now() - this.holdStartedAt;
    this.listening = false;
    this.log('listen-stop', 'hold, for a command');
    if (clip) this.onPiece(clip, ms);
  }

  async commandUp() {
    if (!this.inCommand) return;
    await this.commandStart; // released while recording was still starting: finish once it has
    try {
      if (this.inCommand) await this.finishCommand(); // false if recording could not start (already said)
      await this.resumeIfListening();
    } finally {
      if (this.holdSuspended) {
        this.holdSuspended = false; // Space is still held: carry on recording
        if (!this.session.submitted) await this.holdDown();
      }
    }
  }

  private async finishCommand() {
    this.commandReleasedAt = performance.now();
    if (this.useLive) {
      const text = await this.deps.live!.stopCommand();
      this.inCommand = false;
      await this.heldBack();
      await this.runCommandText(text);
      if (this.listening && this.useLive) this.startLive();
      await this.flushDeferred();
      return;
    }
    const clip = this.deps.capture ? await this.deps.capture.stopCommand() : null;
    if (!clip || !this.deps.stt) {
      this.inCommand = false;
      this.emit();
      await this.heldBack();
      if (!this.deps.stt) await this.say('Speech recognition is not set up. Type the command in the command box.', 'error');
      else await this.say('I did not hear a command.');
      await this.flushDeferred();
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
      await this.heldBack();
      await this.say(
        e instanceof KeyNotSetError ? keyProblem(e.message) : 'I could not reach speech recognition. Try again.',
        'error',
      );
      await this.flushDeferred();
      return;
    }
    this.inCommand = false;
    await this.heldBack();
    await this.runCommandText(text);
    await this.flushDeferred();
  }
  /**
   * What was held back while C was held is said before the command's reply: an answer taken meanwhile
   * ("Recorded: option B"), the summary of a stop that landed meanwhile, and any problems.
   */
  private async heldBack() {
    await this.afterObjective();
    await this.flushDeferred();
  }
  /** Listening, but the voice detector was left paused (a command that says nothing, such as "stop"): resume it. */
  private async resumeIfListening() {
    if (this.listening && !this.useLive && !this.holding && !this.inCommand && !this.speaking && !this.halted) await this.deps.capture?.resumeVad();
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
    const heard = text.trim();
    const m = matchCommand(heard);

    // "Which sentence?" after a replace: only a reply that is not itself a command answers it ("sentence 2",
    // "the second one"). Any command ("go to question 2") runs as itself, and the waiting replace is dropped.
    if (this.pendingReplace && !m.ok) {
      const tokens = normalise(heard);
      if (tokens.some((t) => t === 'cancel' || t === 'no' || t === 'नहीं' || t === 'रद्द')) {
        this.pendingReplace = null;
        return this.feedback(heard, 'Cancelled. Nothing changed.', false);
      }
      const n = sentenceNumberReply(tokens);
      if (n) {
        if (this.session.submitted) return this.submittedReply(heard);
        if (!(await this.ready({ type: 'replace', from: '', to: '' }, heard))) return;
        const pending = this.pendingReplace;
        this.pendingReplace = null;
        if (!pending) return this.feedback(heard, 'New words came in while I waited, so the replace was not done. Say it again.', false);
        return this.edit(heard, 'replace', () => withReadBack(replaceText(this.answer, pending.from, pending.to, n.value)));
      }
    }

    if (!m.ok) {
      this.log('command-unmatched', heard);
      this.commit();
      // the words are read back so the student knows what was heard; a mishearing that lands on a swear word is not
      // spoken aloud. If the phrase was reaching for a safe command, name it (nothing is ever run from a guess).
      const echo = heard.replace(/[.?!।]+$/, '').replace(SWEAR, '…');
      const hint = m.suggestion && SAY_COMMAND[m.suggestion] ? ` Did you mean ${SAY_COMMAND[m.suggestion]}? Hold C and say it.` : ' Say help for the list of commands.';
      const said = heard ? `I heard "${echo}". I did not change anything.${hint}` : 'I did not hear a command.';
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
      this.lastChoice = null;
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

  async execute(intent: Intent, heard: string = intent.type): Promise<void> {
    if (this.session.submitted && CHANGES_ANSWERS.has(intent.type)) return this.submittedReply(heard, intent.type === 'submit' || intent.type === 'confirm');
    if (this.holding && (WAITS_FOR_DICTATION.has(intent.type) || READS_DICTATION.has(intent.type))) {
      // a key (X, or a button) pressed while Space is held: the words so far become a piece first, so the
      // command acts on them; recording carries on afterwards if Space is still held
      await this.suspendHold();
      try {
        return await this.execute(intent, heard);
      } finally {
        if (this.holdSuspended) {
          this.holdSuspended = false;
          if (!this.session.submitted) await this.holdDown();
        }
      }
    }
    if (!(await this.ready(intent, heard))) return;
    // a stop still landing (Space just pressed or let go, or an answer that stopped listening) is reported first
    if (this.stopping && (WAITS_FOR_DICTATION.has(intent.type) || READS_DICTATION.has(intent.type))) await this.stopping;
    // read after the wait: pieces that just landed are part of the answer
    const a = this.answer;
    const S = a.sentences;
    const read = (n: number) => (n >= 1 && n <= S.length ? `Sentence ${n}. ${sentenceText(S[n - 1])}` : noSuchSentence(a, n));

    if (this.pendingSubmit && intent.type !== 'confirm' && intent.type !== 'cancel') this.pendingSubmit = false;
    // a replace waiting for "which sentence" is answered only by the very next reply (runCommandText)
    if (intent.type !== 'cancel') this.pendingReplace = null;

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
        if (intent.sentence && intent.sentence > S.length) return this.feedback(heard, `${noSuchSentence(a, intent.sentence)} Nothing changed.`, false);
        const r = replaceText(a, intent.from, intent.to, intent.sentence === undefined ? undefined : intent.sentence || S.length);
        if (r.needsChoice) this.pendingReplace = { from: intent.from, to: intent.to };
        return this.edit(heard, 'replace', () => withReadBack(r));
      }
      case 'undo': {
        if (this.lastChoice) {
          // choices are not in the undo history; undoing the dictation before it would be a surprise
          const { chosen, others } = this.lastChoice;
          this.lastChoice = null;
          return this.feedback(
            heard,
            `Your last change was choosing question ${chosen} to be marked. Undo does not change a choice, so nothing was undone. To change it, say mark question ${others[0]}. To undo the change before it, say undo again.`,
            false,
          );
        }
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
      case 'append': {
        if (!S.length) return this.feedback(heard, 'The answer is empty. Press Space to dictate.', false);
        const n = intent.sentence || S.length;
        return this.edit(heard, 'add', () => appendToSentence(a, n, intent.text));
      }
      case 'add_after': {
        if (intent.n < 0 || intent.n > S.length) return this.feedback(heard, noSuchSentence(a, intent.n), false);
        this.insertChain = [intent.n === 0 ? null : S[intent.n - 1].id];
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
          return this.feedback(heard, intent.type === 'next_question' ? LAST_QUESTION : intent.type === 'prev_question' ? FIRST_QUESTION : `There is no question ${target + 1}. The paper has ${n} questions.`, false);
        }
        if (this.listening) await this.stopListening();
        this.session.currentQuestion = target;
        this.insertChain = undefined;
        this.blankTarget = undefined;
        this.nextBreak = undefined;
        this.log('nav', String(target + 1));
        await this.feedback(heard, this.describeQuestion(target), false);
        return this.flushDeferred(); // problems held back from the question just left (named by question)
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
      case 'goto_blank':
        return this.feedback(heard, 'This is a written question. There are no blanks.', false);
      case 'choose_question':
        return this.chooseAlternative(intent.n === undefined ? this.session.currentQuestion : intent.n - 1, heard);
      case 'confirm':
        if (!this.pendingSubmit) return this.feedback(heard, 'There is nothing to confirm.', false);
        if (this.listening) await this.stopListening(); // the microphone is off before the paper is handed in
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
        return this.resumeIfListening();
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
          // the blank answered last (if it still has words), otherwise the last filled one
          const latest = this.lastBlank[q.id];
          const last = latest !== undefined && blanks[latest]?.trim() ? latest : blanks.map((b, k) => (b?.trim() ? k : -1)).filter((k) => k >= 0).pop()!;
          removed = `blank ${last + 1}, ${blanks[last]}`;
          blanks[last] = '';
          const blankPieces = [...(a.blankPieces ?? [])];
          if (blankPieces[last]) blankPieces[last] = '';
          next = { ...a, blanks, ...(a.blankPieces ? { blankPieces } : {}) };
        } else {
          removed = current()!;
          next = { ...a, choice: undefined, pieceId: undefined };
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
      case 'append':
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
    if (this.session.submitted) return this.submittedReply(`answer ${value}`);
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

  /** After submitting, nothing changes the answers: say so, change nothing. */
  private submittedReply(heard: string, already = false) {
    return this.feedback(heard, already ? 'Your paper is already submitted.' : 'Your paper is submitted, so nothing can be changed now.', false);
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

/** Said when there is no question to move to (arrow keys and voice alike). */
const FIRST_QUESTION = 'There is no question before this one.';
const LAST_QUESTION = 'The question paper ends after this question.';

/** Swear words a recogniser can produce from an ordinary command ("word count"); never spoken back. */
const SWEAR = /\b(?:cunt|fuck\w*|shit\w*|bitch\w*|bastard|asshole|dick|cock|pussy|chutiya|madarchod|behenchod|bhenchod)\b/gi;

/** Waits for dictation still being written down (ms): before any command; before a change; when listening stops. */
const READ_WAIT_MS = 3000;
const EDIT_WAIT_MS = 12000;
const LANDING_WAIT_MS = 15000;
/** Commands that act on the dictated text, so they must not run before the pieces before them have landed. */
const WAITS_FOR_DICTATION = new Set<Intent['type']>([
  'scratch', 'delete_sentence', 'delete_last', 'replace', 'undo', 'redo', 'add_after', 'append', 'confirm',
  // these decide where the next words go, so the words spoken before them must land first
  'new_paragraph', 'new_point', 'goto_blank',
]);
/** Commands that read the answer or move: they wait briefly, so words just spoken are included first. */
const READS_DICTATION = new Set<Intent['type']>([
  'read_sentence', 'read_last', 'read_from', 'read_answer', 'read_back', 'spell', 'word_count', 'unanswered', 'submit', 'choose_question',
  'next_question', 'prev_question', 'goto_question', 'repeat_question',
]);

/**
 * The reply to "which sentence?" after a replace: the number after "sentence" / "line" / "वाक्य" if there is one
 * ("for sentence 2" is 2, not 4); otherwise the last exact number; a sound-alike ("to", "for") only on its own.
 */
function sentenceNumberReply(tokens: string[]) {
  const nums = tokens.map((_, i) => readNumber(tokens, i));
  for (let i = 0; i < tokens.length; i++) {
    if (!['sentence', 'line', 'वाक्य', 'लाइन'].includes(tokens[i])) continue;
    const j = tokens[i + 1] === 'number' || tokens[i + 1] === 'नंबर' ? i + 2 : i + 1;
    if (nums[j]) return nums[j];
    if (tokens[i] === 'वाक्य' && nums[i - 1]) return nums[i - 1]; // "दो वाक्य"
  }
  // "the second one": "one" is a filler when another number is there
  const exact = nums.filter((n, i) => n?.exact && tokens[i] !== 'one');
  if (exact.length) return exact[0];
  const one = nums.find((n) => n?.exact);
  if (one) return one;
  const any = nums.filter(Boolean);
  return any.length === 1 && tokens.length <= 2 ? any[0] : null;
}
/** Commands refused once the paper is submitted. */
const CHANGES_ANSWERS = new Set<Intent['type']>([
  'scratch', 'delete_sentence', 'delete_last', 'replace', 'undo', 'redo', 'add_after', 'append', 'new_paragraph', 'new_point',
  'goto_blank', 'choose_question', 'submit', 'confirm',
]);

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
    case 'server_key_rejected':
      return 'Sarvam rejected the speech key on this server, so speech cannot be written down. Type your answer instead, and tell the supervisor.';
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
