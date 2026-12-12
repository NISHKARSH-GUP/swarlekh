// Pure document operations with undo/redo. No language model, no rewording.
import type { Answer, Sentence, SentencePart } from './types';
import { splitSentences, wordCount } from './cleanup';

export const sentenceText = (s: Sentence): string => s.parts.map((p) => p.text).join(' ');
export const answerText = (a: Answer): string => a.sentences.map(sentenceText).join(' ');
export const answerWords = (a: Answer): number => wordCount(answerText(a));

const TERMINATED = /[.?!।]["”')\]]*$/;
let idCounter = 0;
export const newId = (prefix: string): string =>
  `${prefix}_${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export interface EditResult {
  answer: Answer;
  /** Short spoken feedback, e.g. "Deleted sentence 2." */
  say: string;
  changed: boolean;
  /** For replace with several matches: ask which sentence. */
  needsChoice?: { count: number; sentences: number[] };
}

/**
 * Append a transcribed piece. If the previous sentence has no end mark, the first fragment
 * continues it (people pause mid-sentence). `insertAt` places new sentences at that index.
 */
export function appendPiece(
  answer: Answer,
  pieceId: string,
  text: string,
  opts: { insertAt?: number; breakKind?: 'paragraph' | 'point' } = {},
): { answer: Answer; added: number[] } {
  const { insertAt, breakKind } = opts;
  const frags = splitSentences(text);
  if (frags.length === 0) return { answer, added: [] };
  const sentences = answer.sentences.map((s) => ({ ...s, parts: [...s.parts] }));
  const at = insertAt === undefined ? sentences.length : Math.max(0, Math.min(insertAt, sentences.length));
  const added: number[] = [];
  let k = 0;
  const prev = sentences[at - 1];
  if (insertAt === undefined && !breakKind && prev && !TERMINATED.test(sentenceText(prev))) {
    prev.parts.push({ pieceId, text: frags[0] });
    added.push(at); // 1-based number of the continued sentence
    k = 1;
  }
  const fresh: Sentence[] = frags.slice(k).map((t, j) => ({
    id: newId('s'),
    parts: [{ pieceId, text: t }],
    ...(j === 0 && breakKind === 'paragraph' ? { paragraphBreak: true } : {}),
    ...(j === 0 && breakKind === 'point' ? { point: true } : {}),
  }));
  sentences.splice(at, 0, ...fresh);
  fresh.forEach((_, j) => added.push(at + j + 1));
  return { answer: { ...answer, sentences }, added };
}

/** Remove everything a piece contributed. */
export function removePiece(answer: Answer, pieceId: string): { answer: Answer; removedText: string } {
  const removed: string[] = [];
  const sentences: Sentence[] = [];
  for (const s of answer.sentences) {
    const keep: SentencePart[] = [];
    for (const p of s.parts) {
      if (p.pieceId === pieceId) removed.push(p.text);
      else keep.push(p);
    }
    if (keep.length) sentences.push({ ...s, parts: keep });
  }
  return { answer: { ...answer, sentences }, removedText: removed.join(' ') };
}

export function deleteSentence(answer: Answer, n: number): EditResult {
  if (n < 1 || n > answer.sentences.length) {
    return { answer, changed: false, say: noSuchSentence(answer, n) };
  }
  const sentences = answer.sentences.filter((_, i) => i !== n - 1);
  return { answer: { ...answer, sentences }, changed: true, say: `Deleted sentence ${n}: ${sentenceText(answer.sentences[n - 1])}` };
}

/**
 * Add words to the end of sentence n, before its full stop: "…using chlorophyll, sunlight." + "and water" →
 * "…using chlorophyll, sunlight and water." The words are a new part with no recording behind them. A spoken
 * "comma" at the start becomes a comma.
 */
export function appendToSentence(answer: Answer, n: number, text: string): EditResult {
  if (n < 1 || n > answer.sentences.length) return { answer, changed: false, say: noSuchSentence(answer, n) };
  const comma = /^\s*(?:comma\s+|,\s*)/i.test(text);
  const words = text.replace(/^\s*(?:comma\s+|,\s*)/i, '').replace(/[.?!।]+$/u, '').trim();
  if (!words) return { answer, changed: false, say: 'I did not hear the words to add. Nothing changed.' };
  const s = answer.sentences[n - 1];
  const parts = [...s.parts];
  const last = parts[parts.length - 1];
  const end = last.text.match(/[.?!।]["”')\]]*$/u)?.[0] ?? '';
  parts[parts.length - 1] = { ...last, text: last.text.slice(0, last.text.length - end.length).replace(/,\s*$/, '') + (comma ? ',' : '') };
  parts.push({ pieceId: null, text: words + end });
  const sentences = answer.sentences.map((x, i) => (i === n - 1 ? { ...x, parts } : x));
  const now = sentenceText(sentences[n - 1]);
  return { answer: { ...answer, sentences }, changed: true, say: `Added to sentence ${n}. It now reads: ${now}` };
}

export function noSuchSentence(answer: Answer, n: number): string {
  const c = answer.sentences.length;
  if (c === 0) return 'The answer is empty.';
  return `There is no sentence ${n}. The answer has ${c} sentence${c === 1 ? '' : 's'}.`;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchCase(found: string, repl: string): string {
  if (found[0] && found[0] === found[0].toUpperCase() && found[0] !== found[0].toLowerCase()) {
    return repl[0].toUpperCase() + repl.slice(1);
  }
  return repl;
}

/**
 * Replace X with Y. Word-boundary, case-insensitive. If X occurs more than once and no sentence
 * is given, nothing changes and the caller asks which sentence.
 */
export function replaceText(answer: Answer, from: string, to: string, inSentence?: number): EditResult {
  const fromClean = from.replace(/[.?!,]+$/, '').trim();
  const toClean = to.replace(/[.?!,]+$/, '').trim();
  // marks count as part of a word: Devanagari vowel signs are marks, so "पौध" must not match inside "पौधा"
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])${escapeRe(fromClean)}(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  const hits: { s: number; count: number }[] = [];
  answer.sentences.forEach((s, i) => {
    const c = (sentenceText(s).match(re) ?? []).length;
    if (c) hits.push({ s: i + 1, count: c });
  });
  const total = hits.reduce((a, h) => a + h.count, 0);
  if (total === 0) return { answer, changed: false, say: `I could not find "${fromClean}". Nothing changed.` };
  if (inSentence === undefined && total > 1) {
    const list = hits.map((h) => h.s);
    return {
      answer,
      changed: false,
      say: `"${fromClean}" appears ${total} times, in sentence${list.length > 1 ? 's' : ''} ${list.join(', ')}. Say the sentence number, or cancel.`,
      needsChoice: { count: total, sentences: list },
    };
  }
  const target = inSentence ?? hits[0].s;
  if (!hits.find((h) => h.s === target)) return { answer, changed: false, say: `Sentence ${target} does not contain "${fromClean}". Nothing changed.` };
  const sentences = answer.sentences.map((s, i) => {
    if (i !== target - 1) return s;
    // replace within each part so audio links survive; a match never spans a part boundary in practice
    let done = false;
    const parts = s.parts.map((p) => {
      if (done) return p;
      const r = new RegExp(re.source, 'iu');
      const m = p.text.match(r);
      if (!m) return p;
      done = true;
      return { ...p, text: p.text.replace(r, (f) => matchCase(f, toClean)) };
    });
    if (!done) {
      // match spans parts: collapse into one part, keep the first piece link
      const joined = sentenceText(s).replace(new RegExp(re.source, 'iu'), (f) => matchCase(f, toClean));
      return { ...s, parts: [{ pieceId: s.parts[0]?.pieceId ?? null, text: joined }] };
    }
    return { ...s, parts };
  });
  return { answer: { ...answer, sentences }, changed: true, say: `Replaced "${fromClean}" with "${toClean}" in sentence ${target}.` };
}

/** Undo/redo over whole-answer snapshots. Simple, exact, and cheap at exam-answer sizes. */
export interface HistoryEntry<T> {
  label: string;
  before: T;
  after: T;
}

export class History<T> {
  private past: HistoryEntry<T>[] = [];
  private future: HistoryEntry<T>[] = [];
  constructor(public readonly limit = 100) {}

  push(label: string, before: T, after: T) {
    this.past.push({ label, before, after });
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
  }
  undo(): HistoryEntry<T> | null {
    const e = this.past.pop();
    if (!e) return null;
    this.future.push(e);
    return e;
  }
  redo(): HistoryEntry<T> | null {
    const e = this.future.pop();
    if (!e) return null;
    this.past.push(e);
    return e;
  }
  get size() {
    return this.past.length;
  }
  toJSON() {
    return { past: this.past, future: this.future };
  }
  static from<T>(data: { past: HistoryEntry<T>[]; future: HistoryEntry<T>[] } | undefined, limit = 100): History<T> {
    const h = new History<T>(limit);
    if (data) {
      h.past = data.past ?? [];
      h.future = data.future ?? [];
    }
    return h;
  }
}
