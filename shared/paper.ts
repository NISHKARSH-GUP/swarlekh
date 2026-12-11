// Parse a pasted block of questions: one per line. Optional marks and word limit at the end:
//   "Describe photosynthesis. (5 marks, 120 words)"   "Describe photosynthesis | 5 | 120"   "1. Define a cell [2]"
import type { Question } from './types';
import { detectKind, optionLine } from './objective';

interface Group {
  line: string;
  options: string[];
  orBefore: boolean;
  /** Where the question's own line is in the block: line index and character offsets (for "Edit"). */
  at: { line: number; start: number; end: number };
}

/** Marks at the end of a line: "(2 marks)", "[2]", "(3 अंक)". */
const MARKS_TAIL = /[([]\s*\d+\s*(?:marks?|अंक)\s*(?:[,;]\s*\d+\s*words?)?\s*[)\]]\s*$|\[\s*\d+\s*\]\s*$/i;

/** Option lines belong to the question above them; a line "OR" joins the questions on either side into a choice. */
function groupLines(block: string): Group[] {
  const groups: Group[] = [];
  let or = false;
  let offset = 0;
  block.split('\n').forEach((raw, n) => {
    const from = offset;
    offset += raw.length + 1;
    const l = raw.trim();
    if (!l) return;
    if (/^[(\-–—\s]*(?:or|अथवा|या)[)\-–—\s]*$/i.test(l)) {
      or = groups.length > 0;
      return;
    }
    // "(a) Define velocity. (2 marks)": a part with its own marks is a question to answer, not an option
    const opt = MARKS_TAIL.test(l) ? null : optionLine(l);
    const last = groups[groups.length - 1];
    if (opt && last && opt[0] === last.options.length && !or) last.options.push(opt[1]);
    else {
      const start = from + raw.indexOf(l);
      groups.push({ line: l, options: [], orBefore: or, at: { line: n, start, end: start + l.length } });
    }
    or = false;
  });
  return groups;
}

/**
 * Where to put the cursor to edit each question in the block: the end of its text, before any marks or word
 * limit written at the end of the line, so that what is typed becomes part of the question.
 */
export function questionCarets(block: string): { line: number; caret: number }[] {
  return groupLines(block).map(({ line, at }) => {
    const tail = line.match(/\s*(?:[([]\s*\d+\s*(?:marks?|अंक|words?)?\s*(?:[,;]\s*\d+\s*words?)?\s*[)\]]|(?:\|\s*\d*\s*)+)\s*[.]?\s*$/i);
    return { line: at.line, caret: at.end - (tail ? tail[0].length : 0) };
  });
}

/**
 * Question types are read from the text (shared/objective.ts): "True or false: …", blanks written as ____, and
 * multiple choice as a question line followed by option lines "A) …", "B) …".
 */
export function parseQuestions(block: string): Question[] {
  const groups = groupLines(block);
  const qs = groups.map(({ line, options }, i) => {
    const q = parseLine(line, i);
    if (options.length >= 2) return { ...q, kind: 'mcq' as const, options };
    const k = detectKind(q.text);
    return k.kind === 'written' ? q : { ...q, kind: k.kind, text: k.text };
  });
  groups.forEach((g, i) => {
    if (!g.orBefore) return;
    const group = qs[i - 1].choiceGroup ?? `c${qs[i - 1].number}`;
    qs[i - 1].choiceGroup = group;
    qs[i].choiceGroup = group;
  });
  return qs;
}

/** "1(iii)" → "1, part 3"; "15(c)(ii)" → "15, part c 2" — how a printed label is spoken. */
/**
 * A question as the examiner should find it on the sheet: by its printed label, plus the number the student
 * hears and uses ("go to question 3") when the two differ, e.g. "question 2 (said as question 3)".
 */
export function sheetName(q: Pick<Question, 'number' | 'label'>): string {
  return q.label && q.label !== String(q.number) ? `question ${q.label} (said as question ${q.number})` : `question ${q.number}`;
}

export function spokenLabel(label: string): string {
  const roman: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12, xiii: 13, xiv: 14, xv: 15, xvi: 16, xvii: 17, xviii: 18, xix: 19, xx: 20 };
  const m = label.match(/^(\d+)((?:\([a-z]+\))*)$/i);
  if (!m) return label;
  const parts = [...m[2].matchAll(/\(([a-z]+)\)/gi)].map((x) => String(roman[x[1].toLowerCase()] ?? x[1].toLowerCase()));
  return parts.length ? `${m[1]}, part ${parts.join(' ')}` : m[1];
}

function parseLine(line: string, i: number): Question {
  // "3. …", "Q3) …", "1(iii). …", "15 (c) (ii) - …": the printed number, with any part labels
  const lm = line.match(/^(?:q(?:uestion)?\s*)?(\d+)((?:\s*\([a-z]{1,5}\))*)\s*[.):-]\s*/i);
  let text = lm ? line.slice(lm[0].length) : line;
  const printed = lm ? `${lm[1]}${lm[2].replace(/\s+/g, '').toLowerCase()}` : '';
  const label = printed && printed !== String(i + 1) ? printed : undefined;
  let marks = 1;
  let wordLimit: number | undefined;
  const pipe = text.split('|').map((x) => x.trim());
  if (pipe.length > 1) {
    text = pipe[0];
    if (/^\d+$/.test(pipe[1] ?? '')) marks = Number(pipe[1]);
    if (/^\d+$/.test(pipe[2] ?? '')) wordLimit = Number(pipe[2]);
  } else {
    // "(120 words)" alone: a word limit, no marks
    const w = text.match(/[([]\s*(\d+)\s*words?\s*[)\]]\s*[.]?\s*$/i);
    const m = w ? null : text.match(/[([]\s*(\d+)\s*(?:marks?|अंक)?\s*(?:[,;]\s*(\d+)\s*words?)?\s*[)\]]\s*[.]?\s*$/i);
    if (w) {
      wordLimit = Number(w[1]);
      text = text.slice(0, w.index).trim();
    } else if (m) {
      marks = Number(m[1]);
      if (m[2]) wordLimit = Number(m[2]);
      text = text.slice(0, m.index).trim();
    }
  }
  return { id: `q${i + 1}`, number: i + 1, text, marks, ...(wordLimit ? { wordLimit } : {}), ...(label ? { label } : {}) };
}
