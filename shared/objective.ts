// Objective questions: true or false, multiple choice, fill in the blank. Fixed rules, no language model.
// What a student says is accepted only when it names exactly one answer; anything unclear is read back and
// nothing is recorded (DECISIONS #43).
import type { Answer, Question } from './types';
import { normalise } from './commands';

export type QuestionKind = 'written' | 'true_false' | 'mcq' | 'fill_blank';
export const kindOf = (q: Question): QuestionKind => q.kind ?? 'written';
export const isObjective = (q: Question) => kindOf(q) !== 'written';

const BLANK_RE = /_{3,}/g;
export const blankCount = (q: Question) => (q.text.match(BLANK_RE) ?? []).length;
export const optionLetter = (i: number) => String.fromCharCode(65 + i);

/** Has this question been answered at all? */
export function isAnswered(q: Question | undefined, a: Answer | undefined): boolean {
  if (!a) return false;
  switch (q ? kindOf(q) : 'written') {
    case 'true_false':
    case 'mcq':
      return Boolean(a.choice);
    case 'fill_blank':
      return Boolean(a.blanks?.some((b) => b && b.trim()));
    default:
      return a.sentences.length > 0;
  }
}

/** The question text with each blank filled in, or spoken as "blank" (numbered when there are several). */
export function fillSentence(q: Question, blanks: (string | undefined)[] = [], empty?: (n: number) => string): string {
  const n = blankCount(q);
  let i = 0;
  return q.text.replace(BLANK_RE, () => {
    const k = i++;
    const v = blanks[k]?.trim();
    return v || (empty ? empty(k + 1) : n > 1 ? `blank ${k + 1}` : 'blank');
  });
}

/** The recorded answer in words: "True", "Option B: Nitrogen", or the completed sentence. Null if none. */
export function answerText(q: Question, a: Answer | undefined): string | null {
  if (!isAnswered(q, a)) return null;
  switch (kindOf(q)) {
    case 'true_false':
      return a!.choice === 'true' ? 'True' : 'False';
    case 'mcq': {
      const i = a!.choice!.charCodeAt(0) - 65;
      return `Option ${a!.choice}: ${q.options?.[i] ?? ''}`.trim();
    }
    case 'fill_blank':
      return fillSentence(q, a!.blanks);
    default:
      return null;
  }
}

/** Key terms that help the recogniser with this question's answer words. */
export function objectiveKeyterms(q: Question): string[] {
  switch (kindOf(q)) {
    case 'true_false':
      return ['true', 'false', 'सही', 'गलत'];
    case 'mcq':
      return [...(q.options ?? []).map((_, i) => `option ${optionLetter(i)}`), ...(q.options ?? []).map((o) => o.slice(0, 64))].slice(0, 50);
    default:
      return [];
  }
}

// ---------- reading what was said ----------

/** Devanagari and Hindi forms Saaras returns for answer words (probed 11 Dec 2026), mapped to one token. */
const ANSWER_WORDS: Record<string, string> = {
  'ट्रू': 'true', 'सही': 'true', 'सत्य': 'true', 'फॉल्स': 'false', 'गलत': 'false', 'असत्य': 'false',
  'विकल्प': 'option', 'ऑप्शन': 'option', 'आप्शन': 'option',
  'ए': 'a', 'बी': 'b', 'सी': 'c', 'डी': 'd', 'ई': 'e', 'क': 'a', 'ख': 'b', 'ग': 'c', 'घ': 'd', 'ङ': 'e',
};
const tokens = (text: string) => normalise(text).map((t) => ANSWER_WORDS[t] ?? t);

/** Words that turn an answer into its opposite. */
const NEGATION = new Set(['not', 'no', 'never', 'isnt', 'isn', 'aint', 'wrong', 'nahi', 'नहीं', 'नही', 'न', 'मत', 'गलत']);

/** Words that may surround an answer without changing it. "not" is deliberately absent. */
const SURROUND = new Set([
  'the', 'answer', 'is', 'it', 'its', 'my', 'i', 'think', 'say', 'this', 'that', 'thats', 'statement', 'choose', 'pick',
  'select', 'correct', 'one', 'please', 'okay', 'ok', 'um', 'uh', 'so', 'will', 'go', 'with', 'for',
  'यह', 'ये', 'है', 'उत्तर', 'जवाब', 'मेरा', 'कथन', 'सवाल', 'प्रश्न', 'का', 'की', 'मैं', 'चुनता', 'चुनती', 'हूं',
]);

export type TrueFalseResult = { ok: true; value: 'true' | 'false' } | { ok: false; reason: 'none' | 'both' | 'extra' };

/** "True", "It is true", "सही" → true. "Not true", "true because…", "true or false" → not accepted. */
export function readTrueFalse(text: string): TrueFalseResult {
  const t = tokens(text);
  const found = new Set(t.filter((w) => w === 'true' || w === 'false'));
  if (found.size === 0) return { ok: false, reason: 'none' };
  if (found.size > 1) return { ok: false, reason: 'both' };
  if (t.some((w) => w !== 'true' && w !== 'false' && !SURROUND.has(w))) return { ok: false, reason: 'extra' };
  return { ok: true, value: [...found][0] as 'true' | 'false' };
}

export type McqResult =
  | { ok: true; index: number; via: 'letter' | 'words' | 'both' }
  | { ok: false; reason: 'none' | 'several' | 'extra' | 'negated'; heard?: string }
  | { ok: false; reason: 'conflict'; said: number; matches: number };

/** After "option", recognisers sometimes write a letter as a word. */
const LETTER_AFTER_OPTION: Record<string, string> = {
  a: 'a', ay: 'a', eh: 'a', of: 'a', b: 'b', be: 'b', bee: 'b', c: 'c', see: 'c', sea: 'c', she: 'c', d: 'd', dee: 'd', di: 'd', the: 'd', e: 'e',
};
/** "option two", and "the second one" (an ordinal alone, used only when no option's own words match). */
const NUMBER_WORD: Record<string, number> = { one: 0, two: 1, to: 1, too: 1, three: 2, four: 3, for: 3, five: 4 };
const ORDINAL: Record<string, number> = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, fifth: 4, '5th': 4 };
const STOP = new Set(['the', 'an', 'of', 'is', 'it', 'its', 'and', 'to', 'in', 'my', 'answer', 'this', 'that', 'option', 'का', 'की', 'के', 'है', 'और']);

function near(a: string, b: string) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5) return false;
  // one edit apart
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) (i++, j++);
    else {
      if (++edits > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else (i++, j++);
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** How well spoken words match an option's text: share of the option's words heard, and words left over. */
function overlap(spoken: string[], option: string) {
  const want = tokens(option).filter((w) => !STOP.has(w));
  if (!want.length) return { score: 0, extra: spoken.length };
  const hit = want.filter((w) => spoken.some((s) => near(s, w))).length;
  const extra = spoken.filter((s) => !want.some((w) => near(s, w))).length;
  return { score: hit / want.length, extra };
}

/**
 * Multiple choice. Accepted: "option B", "B" alone, "option B, nitrogen" (the words are option B's), or just
 * "nitrogen" when it matches one option clearly. Refused, with nothing recorded: two different letters, a letter
 * with another option's words ("option A, nitrogen" when nitrogen is B), or a letter with words that are not
 * its option. The student is told exactly why and asked again.
 */
export function readMcq(text: string, options: string[]): McqResult {
  const t = tokens(text);

  const letters: number[] = [];
  const rest: string[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === 'option' && i + 1 < t.length) {
      const l = LETTER_AFTER_OPTION[t[i + 1]];
      const w = t[i + 1];
      const n = /^\d$/.test(w) ? Number(w) - 1 : l ? l.charCodeAt(0) - 97 : w in NUMBER_WORD ? NUMBER_WORD[w] : w in ORDINAL ? ORDINAL[w] : -1;
      if (n >= 0 && n < options.length) {
        letters.push(n);
        i++;
        continue;
      }
    }
    rest.push(t[i]);
  }
  const content = rest.filter((w) => !SURROUND.has(w) && !STOP.has(w));
  // a letter on its own ("B.") counts only when it is the whole answer
  if (!letters.length && content.length === 1 && /^[a-e]$/.test(content[0])) {
    const n = content[0].charCodeAt(0) - 97;
    if (n < options.length) return { ok: true, index: n, via: 'letter' };
  }
  // "the second one", "the third option": an ordinal on its own, and only if it is not one of the options' words
  if (!letters.length && content.length === 1 && content[0] in ORDINAL && !options.some((o) => tokens(o).includes(content[0]))) {
    const n = ORDINAL[content[0]];
    if (n < options.length) return { ok: true, index: n, via: 'letter' };
  }
  const distinct = [...new Set(letters)];
  if (distinct.length > 1) return { ok: false, reason: 'several' };
  // "It is not oxygen" names what the answer is not: refused, the same rule as true or false. A negative word
  // that belongs to an option ("None of these", "No change") is that option's own text, not a negation.
  const optionWords = new Set(options.flatMap((o) => tokens(o)));
  if (t.some((w) => NEGATION.has(w) && !optionWords.has(w))) return { ok: false, reason: 'negated', heard: text.trim() };

  const scored = options.map((o, i) => ({ i, ...overlap(content, o) }));
  const strong = scored.filter((s) => s.score >= 0.6 && s.extra <= Math.max(1, Math.floor(tokens(options[s.i]).length / 2)));
  const best = [...scored].sort((a, b) => b.score - a.score || a.extra - b.extra)[0];

  if (distinct.length === 1) {
    const said = distinct[0];
    if (!content.length) return { ok: true, index: said, via: 'letter' };
    if (strong.some((s) => s.i === said)) return { ok: true, index: said, via: 'both' };
    const other = strong.find((s) => s.i !== said) ?? (best && best.score >= 0.6 && best.i !== said ? best : undefined);
    if (other) return { ok: false, reason: 'conflict', said, matches: other.i };
    return { ok: false, reason: 'extra', heard: text.trim() };
  }
  // no letter: words alone, if they clearly name one option
  const exact = strong.filter((s) => s.score === 1);
  const pick = exact.length === 1 ? exact[0] : strong.length === 1 ? strong[0] : undefined;
  if (pick && content.length) {
    // "carbon dioxide and oxygen" names two options: the words left after the pick's own must not half-name another
    const own = tokens(options[pick.i]).filter((w) => !STOP.has(w));
    const left = content.filter((s) => !own.some((w) => near(s, w)));
    if (left.length && scored.some((x) => x.i !== pick.i && overlap(left, options[x.i]).score >= 0.5)) return { ok: false, reason: 'several', heard: text.trim() };
    return { ok: true, index: pick.i, via: 'words' };
  }
  return { ok: false, reason: strong.length > 1 ? 'several' : 'none', heard: text.trim() };
}

/** A dictated piece for a blank: the words as said, without the full stop the recogniser adds. */
export const blankWords = (text: string) => text.trim().replace(/[.?!।,;:]+$/u, '').trim();

// ---------- authoring ----------

/**
 * Read question types from pasted text, so a teacher can paste a paper as it is:
 *   "True or false: Sound travels faster than light."   or a line ending "(T/F)" / "[true/false]"
 *   "Which gas do plants take in?" followed by lines "A) Oxygen", "B) Carbon dioxide", …
 *   "Plants make food by ______."  (three or more underscores mark each blank)
 */
export function detectKind(text: string): { kind: QuestionKind; text: string } {
  const tf = text.match(/^\s*(?:true\s*(?:or|\/)\s*false|t\s*\/\s*f)\s*[:\-–.]\s*(.+)$/i);
  if (tf) return { kind: 'true_false', text: tf[1].trim() };
  const tfEnd = text.match(/^(.+?)\s*[([]\s*(?:true\s*(?:or|\/)\s*false|t\s*\/\s*f)\s*[)\]]\s*$/i);
  if (tfEnd) return { kind: 'true_false', text: tfEnd[1].trim() };
  if (BLANK_RE.test(text)) {
    BLANK_RE.lastIndex = 0;
    return { kind: 'fill_blank', text };
  }
  return { kind: 'written', text };
}
/** "A) Oxygen", "(b) Nitrogen", "c. Carbon dioxide", "D - Hydrogen" → [letter index, text]. */
export function optionLine(line: string): [number, string] | null {
  const m = line.match(/^\s*\(?([A-Ea-e])\s*[).:\-–]\s+(.+)$/);
  return m ? [m[1].toUpperCase().charCodeAt(0) - 65, m[2].trim()] : null;
}
