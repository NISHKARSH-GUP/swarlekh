// Command matcher. Fixed vocabulary, tolerant of mishearings, never guesses on low confidence.
import { readNumber } from './numbers';

export type Intent =
  | { type: 'next_question' }
  | { type: 'prev_question' }
  | { type: 'goto_question'; n: number }
  | { type: 'repeat_question' }
  | { type: 'read_answer' }
  | { type: 'read_sentence'; n: number }
  | { type: 'read_last' }
  | { type: 'read_from'; n: number }
  | { type: 'read_back' }
  | { type: 'spell'; word: string }
  | { type: 'scratch' }
  | { type: 'delete_sentence'; n: number }
  | { type: 'delete_last' }
  | { type: 'replace'; from: string; to: string }
  | { type: 'add_after'; n: number }
  | { type: 'new_paragraph' }
  | { type: 'new_point' }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'time_left' }
  | { type: 'word_count' }
  | { type: 'unanswered' }
  | { type: 'submit' }
  | { type: 'confirm' }
  | { type: 'cancel' }
  | { type: 'help' }
  | { type: 'stop' };

export type IntentType = Intent['type'];

export const DESTRUCTIVE: ReadonlySet<IntentType> = new Set(['scratch', 'delete_sentence', 'delete_last', 'replace']);

export type MatchResult =
  | { ok: true; intent: Intent; heard: string; confidence: number }
  | { ok: false; heard: string; reason: 'empty' | 'no_match' | 'low_confidence'; suggestion?: IntentType };

/** Slot markers in templates: {n} number, {w} one word. */
interface Template {
  intent: IntentType;
  pattern: string;
}

const T = (intent: IntentType, ...patterns: string[]): Template[] => patterns.map((pattern) => ({ intent, pattern }));

const NAV_VERBS = ['go to', 'change to', 'switch to', 'move to', 'jump to', 'skip to', 'take me to', 'change', 'switch'];

const TEMPLATES: Template[] = [
  // navigation accepts the everyday verbs people use: go, change, switch, move, jump, skip, take me
  ...T('next_question', 'next question', 'next', 'next one', 'move on', 'go forward', ...NAV_VERBS.map((v) => `${v} next question`)),
  ...T('prev_question', 'previous question', 'previous', 'previous one', 'go back', 'back', 'last question', ...NAV_VERBS.map((v) => `${v} previous question`)),
  ...T('goto_question', 'question {n}', 'open question {n}', 'show question {n}', 'show me question {n}', 'bring up question {n}', 'go question {n}', ...NAV_VERBS.map((v) => `${v} question {n}`)),
  ...T('repeat_question', 'repeat the question', 'repeat question', 'read the question', 'read question', 'what is the question', 'repeat'),
  ...T('read_answer', 'read my answer', 'read the answer', 'read answer', 'read everything', 'read all', 'read it all'),
  ...T('read_sentence', 'read sentence {n}', 'read sentence number {n}', 'read line {n}'),
  ...T('read_last', 'read the last sentence', 'read last sentence', 'read the last line'),
  ...T('read_from', 'read from sentence {n}', 'read from {n}', 'read from line {n}'),
  ...T('read_back', 'read that back', 'read back', 'read that', 'read it back', 'what did i say'),
  ...T('spell', 'spell {w}', 'spell the word {w}', 'spell word {w}'),
  ...T('scratch', 'scratch that', 'scratch', 'strike that', 'delete that', 'remove that', 'scrap that'),
  ...T('delete_sentence', 'delete sentence {n}', 'delete sentence number {n}', 'remove sentence {n}', 'delete line {n}'),
  ...T('delete_last', 'delete the last sentence', 'delete last sentence', 'remove the last sentence', 'remove last sentence'),
  ...T('add_after', 'add after sentence {n}', 'add after {n}', 'insert after sentence {n}', 'add after line {n}'),
  ...T('new_paragraph', 'new paragraph', 'next paragraph', 'paragraph'),
  ...T('new_point', 'new point', 'next point', 'new bullet', 'point'),
  ...T('undo', 'undo', 'undo that', 'undo it'),
  ...T('redo', 'redo', 'redo that', 'redo it', 'put it back', 'put that back', 'bring it back'),
  ...T('time_left', 'time left', 'how much time', 'how much time is left', 'how much time left', 'what is the time left', 'time'),
  ...T('word_count', 'word count', 'how many words', 'count words', 'words'),
  ...T('unanswered', 'which questions are unanswered', 'unanswered questions', 'unanswered', 'which are unanswered', 'what is left'),
  ...T('submit', 'submit', 'submit the paper', 'submit paper', 'submit my answers', 'finish', 'i am done'),
  ...T('confirm', 'confirm', 'yes confirm', 'yes', 'confirmed'),
  ...T('cancel', 'cancel', 'no cancel', 'no', 'go back to writing'),
  ...T('help', 'help', 'what can i say', 'commands', 'help me'),
  ...T('stop', 'stop', 'stop reading', 'quiet', 'silence'),
];

/** Words a recogniser commonly swaps for a command word. Maps heard → canonical. */
const SOUNDALIKES: Record<string, string> = {
  sentense: 'sentence', sentences: 'sentence', sentance: 'sentence', centence: 'sentence', sentenced: 'sentence',
  scratched: 'scratch', scrach: 'scratch', scratches: 'scratch', thats: 'that', dat: 'that',
  red: 'read', reed: 'read', reid: 'read', reads: 'read',
  delete: 'delete', deleted: 'delete', dilate: 'delete', delight: 'delete', deletes: 'delete',
  replays: 'replace', replaced: 'replace', places: 'replace', 'replace': 'replace',
  quest: 'question', questions: 'question', questin: 'question',
  nex: 'next', necks: 'next', text: 'next', nekst: 'next',
  undue: 'undo', andu: 'undo', undoo: 'undo', 'un-do': 'undo',
  redu: 'redo', 'ree-do': 'redo', reado: 'redo', rido: 'redo', reedo: 'redo',
  paragraphs: 'paragraph', 'para': 'paragraph',
  sumit: 'submit', summit: 'submit', submits: 'submit',
  conform: 'confirm', confirmed: 'confirm',
  ad: 'add', and: 'add', at: 'add',
  after: 'after', aftr: 'after', last: 'last', lust: 'last', lost: 'last',
  my: 'my', mai: 'my', ma: 'my',
  hell: 'help', helped: 'help', 'help.': 'help',
  spel: 'spell', spells: 'spell', spill: 'spell', spelled: 'spell', spelt: 'spell',
};

/** Words that may surround a command without changing it. */
const FILLER = new Set(['please', 'um', 'uh', 'umm', 'okay', 'ok', 'so', 'now', 'can', 'you', 'could', 'kindly', 'swarlekh', 'hey', 'just', 'the', 'a']);

export function normalise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  const d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[n];
}

/** Score a heard word against a template literal: 1 exact, 0.85 sound-alike, 0.7 near spelling, 0 no. */
function wordScore(heard: string, lit: string): number {
  if (heard === lit) return 1;
  if (SOUNDALIKES[heard] === lit) return 0.85;
  if (lit.length >= 5 && levenshtein(heard, lit) <= 1) return 0.7;
  if (lit.length >= 8 && levenshtein(heard, lit) <= 2) return 0.65;
  return 0;
}

interface Attempt {
  intent: Intent;
  score: number;
}

function tryTemplate(tpl: Template, tokens: string[]): Attempt | null {
  const pat = tpl.pattern.split(' ');
  let i = 0;
  let total = 0;
  let n: number | undefined;
  let w: string | undefined;
  for (const p of pat) {
    // skip fillers in the heard stream that are not literally in the pattern
    while (i < tokens.length && FILLER.has(tokens[i]) && tokens[i] !== p) i++;
    if (p === '{n}') {
      // allow an optional "number" word before the value
      if (tokens[i] === 'number' || tokens[i] === 'no') i++;
      const num = readNumber(tokens, i);
      if (!num) return null;
      n = num.value;
      i += num.consumed;
      total += num.exact ? 1 : 0.8;
      continue;
    }
    if (p === '{w}') {
      if (i >= tokens.length) return null;
      let rest = tokens.slice(i);
      if (rest[0] === 'the' && rest[1] === 'word') rest = rest.slice(2);
      else if (rest[0] === 'word' && rest.length > 1) rest = rest.slice(1);
      if (rest.length === 0) return null;
      w = rest.join(' ');
      i = tokens.length;
      total += 1;
      continue;
    }
    const s = i < tokens.length ? wordScore(tokens[i], p) : 0;
    if (s === 0) return null;
    total += s;
    i++;
  }
  while (i < tokens.length && FILLER.has(tokens[i])) i++;
  if (i !== tokens.length) return null; // unexplained words → not this template
  const score = total / pat.length;
  const intent = { type: tpl.intent, ...(n !== undefined ? { n } : {}), ...(w !== undefined ? { word: w } : {}) } as Intent;
  if ('n' in intent && (intent.n < 1 || intent.n > 999)) return null;
  return { intent, score };
}

const REPLACE_RE = /^(?:please\s+)?(?:replace|change|replays|replaced)\s+(.+?)\s+(?:with|by|into|width|wit)\s+(.+?)$/i;

/** Thresholds. Destructive actions demand more certainty. */
export const MIN_CONFIDENCE = 0.75;
export const MIN_CONFIDENCE_DESTRUCTIVE = 0.85;

export function matchCommand(raw: string): MatchResult {
  const whole = matchOne(raw);
  if (whole.ok) return whole;
  // "Read sentence 2. Read sentence 2." or "Um. Read sentence 2.": accept only if every
  // matched segment agrees and nothing else in the clip looks like a different command.
  const segs = raw.split(/[.?!।]+/).map((s) => s.trim()).filter(Boolean);
  if (segs.length > 1) {
    const hits = segs.map(matchOne).filter((r): r is Extract<MatchResult, { ok: true }> => r.ok);
    const key = (r: Extract<MatchResult, { ok: true }>) => JSON.stringify(r.intent);
    if (hits.length && hits.every((h) => key(h) === key(hits[0]))) {
      const others = segs.filter((s) => !matchOne(s).ok && normalise(s).some((t) => !FILLER.has(t)));
      if (others.length === 0) return { ...hits[0], heard: raw.trim() };
    }
  }
  return whole;
}

function matchOne(raw: string): MatchResult {
  const heard = raw.trim();
  const tokens = normalise(heard);
  if (tokens.length === 0) return { ok: false, heard, reason: 'empty' };

  // replace X with Y: keep the user's words verbatim
  const cleaned = heard.replace(/[.?!।"“”]+$/g, '').replace(/^["“]|["”]$/g, '').trim();
  const rm = cleaned.match(REPLACE_RE);
  if (rm) {
    const from = rm[1].replace(/^["“'‘]|["”'’]$/g, '').trim();
    const to = rm[2].replace(/^["“'‘]|["”'’]$/g, '').trim();
    // "replace X with X" can never be intended; the recogniser normalised a misspelling. Do nothing.
    if (from && to && from.toLowerCase() === to.toLowerCase()) return { ok: false, heard, reason: 'low_confidence', suggestion: 'spell' };
    if (from && to) return { ok: true, intent: { type: 'replace', from, to }, heard, confidence: 1 };
  }

  let best: Attempt | null = null;
  for (const tpl of TEMPLATES) {
    const a = tryTemplate(tpl, tokens);
    if (a && (!best || a.score > best.score)) best = a;
  }
  if (!best) {
    // find which command it looked like, for the help offer
    const first = tokens.find((t) => !FILLER.has(t));
    const guess = first ? TEMPLATES.find((tpl) => wordScore(first, tpl.pattern.split(' ')[0]) > 0)?.intent : undefined;
    return { ok: false, heard, reason: 'no_match', suggestion: guess };
  }
  const need = DESTRUCTIVE.has(best.intent.type) ? MIN_CONFIDENCE_DESTRUCTIVE : MIN_CONFIDENCE;
  if (best.score < need) return { ok: false, heard, reason: 'low_confidence', suggestion: best.intent.type };
  return { ok: true, intent: best.intent, heard, confidence: best.score };
}

/** Key terms sent to the recogniser for command clips (Sarvam allows up to 50). */
/**
 * Key terms sent to the recogniser for command clips (Sarvam allows 50). Order matters: with "undo" listed
 * before "redo", a clear "Redo." came back as "Undo."; with "redo" first both are recognised (tested on the
 * owner's recordings, 28 Nov 2026; DECISIONS #32).
 */
export const COMMAND_KEYTERMS: string[] = [
  'redo', 'undo',
  'scratch that',
  'read sentence',
  'read my answer',
  'read the last sentence',
  'read from sentence',
  'read that back',
  'spell',
  'delete sentence',
  'delete the last sentence',
  'replace',
  'with',
  'add after sentence',
  'new paragraph',
  'new point',
  'next question',
  'put it back',
  'previous question',
  'go to question',
  'repeat the question',
  'time left',
  'word count',
  'unanswered',
  'submit',
  'confirm',
  'cancel',
  'help',
  'what can I say',
];
