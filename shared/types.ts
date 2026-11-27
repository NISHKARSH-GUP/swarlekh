// Shared document model. Paper → Questions → Answer → ordered Sentences.

export interface Question {
  id: string;
  number: number; // 1-based, as printed
  text: string;
  marks: number;
  wordLimit?: number;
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
    | 'edit' | 'speak-start' | 'speak-end' | 'nav' | 'submit';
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
  review?: { uncorrectedErrors?: number; note?: string }; // entered by a supervisor after reading the sheet
}
