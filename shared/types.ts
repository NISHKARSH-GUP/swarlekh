// Shared document model. Paper → Questions → Answer → ordered Sentences.

export interface Question {
  id: string;
  number: number; // 1-based, as printed
  text: string;
  marks: number;
  wordLimit?: number;
  /** Written by default. Objective kinds change how the question is read and how answers are taken (shared/objective.ts). */
  kind?: 'written' | 'true_false' | 'mcq' | 'fill_blank';
  /** Multiple choice: the options, in order (A, B, C, …). */
  options?: string[];
  /** The number as printed on the paper when it differs from `number`, e.g. "1(iii)" or "15(c)(ii)". */
  label?: string;
  /** Internal choice: questions with the same group are alternatives ("OR"); the student answers one of them. */
  choiceGroup?: string;
}

export interface Paper {
  id: string;
  title: string;
  language: LanguageCode;
  durationMin: number;
  extraTimeMin: number;
  questions: Question[];
}

/** A captured audio piece. Audio is saved before it is transcribed. */
export interface Piece {
  id: string;
  questionId: string;
  createdAt: number;
  durationMs: number;
  status: 'saved' | 'transcribing' | 'done' | 'failed';
  text?: string; // cleaned text appended to the answer
  /** Recognition gave up on this clip (it was refused, not a network problem); its audio is kept for the supervisor. */
  gaveUp?: boolean;
}

/** Text plus the audio piece it came from (null when typed or edited in). */
export interface SentencePart {
  pieceId: string | null;
  text: string;
}

export interface Sentence {
  id: string;
  parts: SentencePart[]; // joined with spaces to form the sentence
  paragraphBreak?: boolean; // starts a new paragraph
  point?: boolean; // starts a new bullet point
}

export interface Answer {
  questionId: string;
  sentences: Sentence[];
  /** True or false: 'true' | 'false'. Multiple choice: the option letter, 'A', 'B', … */
  choice?: string;
  /** Fill in the blank: the words for each blank, in order. */
  blanks?: string[];
  /** The recording behind `choice` (undo brings back the answer and its recording together). */
  pieceId?: string;
  /** Fill in the blank: the recording behind each blank's words. */
  blankPieces?: string[];
}

export type LanguageCode =
  | 'en-IN' | 'hi-IN' | 'bn-IN' | 'gu-IN' | 'kn-IN' | 'ml-IN'
  | 'mr-IN' | 'od-IN' | 'pa-IN' | 'ta-IN' | 'te-IN';

export const LANGUAGES: { code: LanguageCode; name: string; native: string; tested: boolean }[] = [
  { code: 'en-IN', name: 'English', native: 'English', tested: true },
  { code: 'hi-IN', name: 'Hindi', native: 'हिन्दी', tested: true },
  { code: 'bn-IN', name: 'Bengali', native: 'বাংলা', tested: false },
  { code: 'gu-IN', name: 'Gujarati', native: 'ગુજરાતી', tested: false },
  { code: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ', tested: false },
  { code: 'ml-IN', name: 'Malayalam', native: 'മലയാളം', tested: false },
  { code: 'mr-IN', name: 'Marathi', native: 'मराठी', tested: false },
  { code: 'od-IN', name: 'Odia', native: 'ଓଡ଼ିଆ', tested: false },
  { code: 'pa-IN', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', tested: false },
  { code: 'ta-IN', name: 'Tamil', native: 'தமிழ்', tested: false },
  { code: 'te-IN', name: 'Telugu', native: 'తెలుగు', tested: false },
];

export interface LogEvent {
  t: number;
  type:
    | 'listen-start' | 'listen-stop' | 'piece' | 'command' | 'command-unmatched'
    | 'edit' | 'speak-start' | 'speak-end' | 'nav' | 'submit' | 'choose' | 'time-up'
    /** An objective answer was taken ('question 3: Option B: Carbon dioxide'). */
    | 'answer'
    /** Recognition refused a clip twice; its audio is kept and listed on the answer sheet. */
    | 'piece-failed';
  detail?: string;
}

export interface SessionState {
  id: string;
  paperId: string;
  createdAt: number;
  updatedAt: number;
  currentQuestion: number; // index into paper.questions
  answers: Record<string, Answer>;
  pieces: Record<string, Piece>;
  log: LogEvent[];
  submitted: boolean;
  startedAt?: number; // timer start (first intro)
  announced?: string[]; // timer announcements already spoken
  pieceOrder?: string[]; // capture order, for "scratch that"
  metrics?: { feedbackMs: { kind: 'command' | 'piece' | 'tick'; ms: number }[] };
  language?: LanguageCode; // answer language chosen by the student
  speechRate?: number; // reading speed chosen by the student (1 = normal), applied on playback
  holdToTalk?: boolean; // record only while Space is held (noisy rooms), instead of listening for pauses
  review?: { uncorrectedErrors?: number; note?: string }; // entered by a supervisor after reading the sheet
  /** Internal choice: for each choice group, the question the student chose to be marked (shared/choice.ts). */
  choices?: Record<string, string>;
  audit?: AuditEntry[]; // tamper-evident record of every answer change (shared/audit.ts)
  /** Server-owned: saves whose record did not continue the stored one. Never taken from the client. */
  integrity?: { breaks: { at: number; storedLength: number; receivedLength: number }[] };
}

/** One link in the answer record. hash = sha256(prev + JSON of [seq, t, kind, qid, digest]). */
export interface AuditEntry {
  seq: number; // 1-based position in the chain
  t: number;
  kind: string; // what caused it: the latest log event type ('edit', 'piece', ...), 'change' or 'submit'
  qid: string; // question id, or '*' for submit
  digest: string; // answerDigest of that question (for submit: over all question digests)
  prev: string; // hash of the entry before, or GENESIS
  hash: string;
}
