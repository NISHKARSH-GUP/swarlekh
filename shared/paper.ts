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

/**
 * Marks at the end of a line that make a lettered line a question part: "(2 marks)", "[3 अंक]", or a bare "[2]"
 * after a space. A bare "[2]" counts only on the first lettered line ("A) What kept him happy? [2]"): at the end
 * of a later line it is the marks printed after a question's last option. "A) P[1][1]" (no space) is an option.
 */
const MARKS_TAIL = /[([]\s*\d+\s*(?:marks?|अंक)\s*(?:[,;]\s*\d+\s*words?)?\s*[)\]]\s*$/i;
const BARE_MARKS_TAIL = /\s\[\s*\d{1,2}\s*\]\s*$/;

/** Option lines belong to the question above them; a line "OR" joins the questions on either side into a choice. */
function groupLines(block: string): Group[] {
  const groups: Group[] = [];
  let or = false;
  let lastWasPart = false;
  let offset = 0;
  block.split('\n').forEach((raw, n) => {
    const from = offset;
    offset += raw.length + 1;
    const l = raw.trim();
    if (!l) return;
    if (/^[(\-–—\s]*(?:or|अथवा|या)[)\-–—\s]*$/i.test(l)) {
      or = groups.length > 0;
      lastWasPart = false;
      return;
    }
    const opt = optionLine(l);
    const last = groups[groups.length - 1];
    // "(a) Define velocity. (2 marks)": a part with its own marks is a question to answer, not an option; so is
    // the part after it. A line that carries on a run of options ("D) …" after A to C) stays an option.
    const part = Boolean(opt) && !or && (lastWasPart ? opt![0] > 0 : opt![0] === 0 && (MARKS_TAIL.test(l) || BARE_MARKS_TAIL.test(l)));
    if (opt && !part && last && opt[0] === last.options.length && !or) last.options.push(opt[1]);
    else {
      const start = from + raw.indexOf(l);
      groups.push({ line: l, options: [], orBefore: or, at: { line: n, start, end: start + l.length } });
    }
    lastWasPart = part;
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
  const qs = groups.map(({ line, options: opts }, i) => {
    let options = opts;
    const q = parseLine(line, i);
    if (options.length >= 2) {
      // "(d) None of these [1]": marks printed at the end of the last option belong to the question
      // (after a space, 1 to 10, and only when no other option ends in a bracketed number: "x[1]" is an array element)
      const tail = options[options.length - 1].match(/\s+\[\s*([1-9]|10)\s*\]\s*$/);
      const arrays = options.slice(0, -1).some((o) => /\[\s*\d+\s*\]\s*$/.test(o));
      if (tail && !arrays && (!q.marksGiven || Number(tail[1]) === q.marks) && tail.index! > 0) {
        options = [...options.slice(0, -1), options[options.length - 1].slice(0, tail.index).trim()];
        q.marks = Number(tail[1]);
      }
      const { marksGiven: _, ...rest } = q;
      return { ...rest, kind: 'mcq' as const, options };
    }
    delete q.marksGiven;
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

function parseLine(line: string, i: number): Question & { marksGiven?: boolean } {
  // "3. …", "Q3) …", "Q.1 …", "1(iii). …", "1(a) Define …", "15 (c) (ii) - …": the printed number, with any part
  // labels (a number alone needs a full stop or bracket after it: "10 students …" is not question 10)
  const lm =
    line.match(/^q(?:uestion)?\s*[.\-]?\s*(\d+)((?:\s*\([a-z]{1,5}\))*)\s*[.):-]?\s+/i) ??
    line.match(/^(\d+)((?:\s*\([a-z]{1,5}\))+)\s*[.):-]?\s+/i) ??
    line.match(/^(\d+)()\s*[.):-]\s*/);
  let text = lm ? line.slice(lm[0].length) : line;
  const printed = lm ? `${lm[1]}${lm[2].replace(/\s+/g, '').toLowerCase()}` : '';
  const label = printed && printed !== String(i + 1) ? printed : undefined;
  let marks = 1;
  let marksGiven = false;
  let wordLimit: number | undefined;
  const pipe = text.split('|').map((x) => x.trim());
  if (pipe.length > 1) {
    text = pipe[0];
    if (/^\d+$/.test(pipe[1] ?? '')) (marks = Number(pipe[1])), (marksGiven = true);
    if (/^\d+$/.test(pipe[2] ?? '')) wordLimit = Number(pipe[2]);
  } else {
    // "(5 marks, 120 words)", or each in its own brackets in either order: "(5 marks) (80 words)";
    // "(120 words)" alone is a word limit, no marks
    for (let k = 0; k < 2; k++) {
      const w = wordLimit === undefined ? text.match(/[([]\s*(\d+)\s*words?\s*[)\]]\s*[.]?\s*$/i) : null;
      const m = w || marksGiven ? null : text.match(/[([]\s*(\d+)\s*(?:marks?|अंक)?\s*(?:[,;]\s*(\d+)\s*words?)?\s*[)\]]\s*[.]?\s*$/i);
      if (w) {
        wordLimit = Number(w[1]);
        text = text.slice(0, w.index).trim();
      } else if (m) {
        marks = Number(m[1]);
        marksGiven = true;
        if (m[2]) wordLimit = Number(m[2]);
        text = text.slice(0, m.index).trim();
      } else break;
    }
  }
  return { id: `q${i + 1}`, number: i + 1, text, marks, marksGiven, ...(wordLimit ? { wordLimit } : {}), ...(label ? { label } : {}) };
}
