// Turn the text of an uploaded question paper (PDF or Word) into Swarlekh's paste format, with warnings.
// Fixed rules, no language model. Tuned on CBSE and ICSE English-medium layouts (DECISIONS #46). The result is
// always shown to the supervisor for review before it is saved; nothing here is trusted blindly.

/**
 * A stem that offers a choice between its parts: "any one of the following", "answer either (a) or (b)",
 * "attempt either part". A bare "either" is not enough: "classify each as either an acid or a base" asks for
 * every part.
 */
const CHOICE_STEM = /\bany one\b|\b(?:answer|attempt|do|write|solve)\s+(?:either|any one)\b|\beither\s+(?:of\s+(?:the|these|them)\b|part\b|\(?(?:[a-e]|[ivx]{1,4}|\d{1,2})\)?\s+or\s+\(?(?:[a-e]|[ivx]{1,4}|\d{1,2})\)?(?:\s|[.,:]|$))/i;

export interface ImportResult {
  /** Questions in the paste format (shared/paper.ts parseQuestions reads it). Empty when nothing usable was found. */
  text: string;
  title?: string;
  durationMin?: number;
  maxMarks?: number;
  /** "This question paper contains N questions", when the paper says so. */
  statedCount?: number;
  /** Main question numbers found, in order (for checks). */
  mainNumbers: number[];
  warnings: string[];
}

// ---------- line cleaning ----------

const FOOTER_RES = [
  /\bpage\s*\d+\s*(?:of\s*\d+)?\b/i,
  /^p\.?\s*t\.?\s*o\.?$/i,
  /\bP\.T\.O\.?$/,
  /\bturn over\b/i,
  /^T\d{2}\s+\d{3}(?:\s+\d+)?(?:\s+turn over)?$/i,
  /^\[\s*\]$/,
  /©\s*copyright/i,
  /^this (?:question )?paper consists of\b/i,
  /^[*\s]+$/,
  /^-+\s*\d*\s*-+$/,
  /^\d{1,3}$/, // page numbers, stray subscripts
  /^\d+\/\d+\/\d+(?:\s|$)/, // CBSE set codes like 31/2/1
  /^\s*(?:end of (?:the )?(?:question )?paper|\*{3,}|#)\s*$/i,
];

const DEVANAGARI = /[\u0900-\u097F]/;
/** Text drawn with a font that has no usable character map comes out as private-use characters. */
const unreadable = (l: string) => (l.match(/[\uE000-\uF8FF]/g)?.length ?? 0) > Math.max(2, l.replace(/\s/g, '').length * 0.3);
const foreign = (l: string) => DEVANAGARI.test(l) || looksLikeLegacyHindi(l) || unreadable(l);

/** Text in legacy Hindi fonts (Kruti Dev and similar) comes out as Latin gibberish like "fuEufyf[kr fo"k;ksa". */
export function looksLikeLegacyHindi(line: string): boolean {
  const words = line.split(/\s+/).filter((w) => w.length >= 3);
  if (words.length < 3) return false;
  const odd = words.filter(
    (w) => /[a-z][A-Z]|[a-z][[\];'"\/~^&±][a-z]|^[,;\/]|[A-Za-z]{3,}[¼½¾]|[kK]ZS|[ksA]{3}/.test(w) || (/^[a-z]{4,}$/.test(w) && !/[aeiouy]/.test(w)),
  ).length;
  return odd / words.length >= 0.3;
}

/** Lines that repeat on many pages (running headers and footers), compared with digits masked. */
function repeatedLines(pages: string[][]): Set<string> {
  const count = new Map<string, number>();
  // only the first and last three lines of a page can be running headers or footers
  for (const p of pages) for (const k of new Set([...p.slice(0, 3), ...p.slice(-3)].map(maskDigits))) count.set(k, (count.get(k) ?? 0) + 1);
  const min = Math.max(3, Math.ceil(pages.length * 0.4));
  return new Set([...count].filter(([k, n]) => n >= min && k.length <= 80 && !/^(?:question|q\.?)\s*#|^#\s*[.)]|^\(/i.test(k)).map(([k]) => k));
}
const maskDigits = (l: string) => l.replace(/\d+/g, '#');

// ---------- metadata ----------

const WORD_NUM: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

export function readDuration(lines: string[]): number | undefined {
  for (const l of lines.slice(0, 60)) {
    const m = l.match(/time\s*(?:allowed|allotted)?\s*[:\-–]?\s*(\d+(?:\.\d+)?|one|two|three|four)\s*(½|and a half|1\/2)?\s*(hours?|hrs?|minutes?|mins?)/i);
    if (!m) continue;
    let n = WORD_NUM[m[1].toLowerCase()] ?? Number(m[1]);
    if (m[2]) n += 0.5;
    return /^min/i.test(m[3]) ? Math.round(n) : Math.round(n * 60);
  }
  return undefined;
}

function readMaxMarks(lines: string[]): number | undefined {
  for (const l of lines.slice(0, 60)) {
    const m = l.match(/max(?:imum)?\.?\s*marks?\s*[:\-–]?\s*(\d{1,3})/i);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function readStatedCount(lines: string[]): number | undefined {
  for (const l of lines.slice(0, 120)) {
    const m = l.match(/(?:paper|this question paper)\s+(?:contains|comprises|has)\s+(\d{1,3})\s+questions/i);
    if (m) return Number(m[1]);
  }
  return undefined;
}

function readTitle(lines: string[]): string | undefined {
  for (const l of lines.slice(0, 25)) {
    if (l.length < 4 || l.length > 50) continue;
    if (!/^[A-Z][A-Z &().,–-]+$/.test(l)) continue;
    if (/^(?:SECTION|GENERAL INSTRUCTIONS|INSTRUCTIONS?|NOTE|SET|CODE|SERIES|ROLL|Q\.?P\.?)\b/.test(l)) continue;
    return l
      .toLowerCase()
      .replace(/\b[a-z]/g, (c) => c.toUpperCase())
      .replace(/\s+/g, ' ')
      .trim();
  }
  return undefined;
}

// ---------- structure ----------

type LabelKind = 'roman' | 'letter' | 'upper';
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'];

interface Part {
  labels: string[]; // e.g. ['iii', 'a']
  lines: string[];
}
interface Unit {
  label: string; // the depth-one label, e.g. 'iii' or 'a'; '' when the question has no parts
  head: string[]; // the unit's own lines
  subs: Part[]; // deeper parts, kept in the text (or turned into options)
  options: string[];
  orBefore: boolean; // an "OR" line came just before this unit
}
interface Main {
  n: number;
  stem: string[];
  units: Unit[];
  stemOptions: string[];
  orNext: boolean;
}

const LABEL_RE = /^\(\s*([a-zA-Z]{1,5})\s*\)\s*/;
const UPPER_OPTS_RE = /(?:^|\s)(?=\(\s*[A-E]\s*\)\s)/;

function labelKind(raw: string, prevAtLevel: string | undefined): LabelKind | null {
  if (/^[A-E]$/.test(raw)) return 'upper';
  const l = raw.toLowerCase();
  if (raw !== l) return null;
  if (ROMAN.includes(l)) {
    // (i) after (h), (v) after (u), (x) after (w): letters, not roman numerals
    if (l.length === 1 && prevAtLevel && prevAtLevel.length === 1 && prevAtLevel.charCodeAt(0) + 1 === l.charCodeAt(0)) return 'letter';
    return 'roman';
  }
  return l.length === 1 ? 'letter' : null;
}

/** Peel the labels off the start of a line: "(iii) (a) Which…" → [['iii','a'], 'Which…']. */
function peelLabels(line: string): [string[], string] {
  const out: string[] = [];
  let rest = line;
  for (let m = rest.match(LABEL_RE); m && out.length < 3; m = rest.match(LABEL_RE)) {
    // "(A) Both Assertion…" is an option; "(R) : …" is not a label at all
    if (!/^(?:[a-zA-Z]|[ivx]{1,5})$/.test(m[1])) break;
    if (/^[A-E]$/.test(m[1]) && out.length) break;
    if (/^[F-Z]$/.test(m[1])) break;
    out.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return [out, rest];
}

const OR_RE = /^\(?\s*or\s*\)?$/i;

/** Marks written at the end of a line: "[2]", "(2 marks)", or CBSE's bare trailing "… : 1", "2+2+1=5". */
function takeMarks(line: string, bareAllowed: boolean): [number | undefined, string] {
  let m = line.match(/\s*\[\s*(\d{1,2})\s*(?:marks?)?\s*\]\s*/i);
  if (m) return [Number(m[1]), (line.slice(0, m.index) + ' ' + line.slice(m.index! + m[0].length)).trim()];
  m = line.match(/\s*\(\s*(\d{1,2})\s*marks?\s*\)\s*$/i);
  if (m) return [Number(m[1]), line.slice(0, m.index).trim()];
  if (bareAllowed) {
    m = line.match(/\s(\d{1,2}(?:\s*\+\s*\d{1,2})+\s*=\s*(\d{1,2}))$/);
    if (m) return [Number(m[2]), line.slice(0, m.index).trim()];
    m = line.match(/(?<=[a-zA-Z?:.)'’”"]\s{0,3})\s(\d{1,2})$/);
    if (m && Number(m[1]) >= 1 && Number(m[1]) <= 10) return [Number(m[1]), line.slice(0, m.index).trim()];
  }
  return [undefined, line];
}

function joinLines(lines: string[]): string {
  let out = '';
  for (const l of lines) {
    if (!out) out = l;
    else if (/[a-z]-$/.test(out) && /^[a-z]/.test(l)) out += l;
    else out += ' ' + l;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** Split "(A) Hydrotropism (B) Geotropism" into its options, only at the next letter in order, so that
 *  "(A) Both Assertion (A) and Reason (R) are true" stays one option. */
function splitUpperOptions(line: string): string[] {
  const out: string[] = [];
  let rest = line.trim();
  let letter = rest.match(/^\(\s*([A-Ea-e])\s*\)/)![1];
  rest = rest.replace(/^\(\s*[A-Ea-e]\s*\)\s*/, '');
  for (;;) {
    const next = String.fromCharCode(letter.charCodeAt(0) + 1);
    const m = rest.match(new RegExp(`\\s\\(\\s*${next}\\s*\\)\\s`));
    if (!m) break;
    out.push(rest.slice(0, m.index).trim());
    rest = rest.slice(m.index! + m[0].length);
    letter = next;
  }
  out.push(rest.trim());
  return out.filter(Boolean);
}

/** The paper's lines without running headers, footers, page numbers and lines in other scripts. */
export function cleanLines(pages: string[][]): string[] {
  const repeated = repeatedLines(pages);
  return pages
    .flat()
    .filter((l) => !foreign(l))
    .map((l) => l.replace(/[\uE000-\uF8FF]/g, '\u25A1').trim()) // private-use glyphs (lost symbols) become a box
    .map((l) => l.replace(/`\s?(?=\d)/g, '\u20B9')) // some papers' fonts print the rupee sign as a backtick
    .filter((l) => l && !repeated.has(maskDigits(l)) && !FOOTER_RES.some((r) => r.test(l)));
}

// ---------- tables ----------

const startsQuestion = (l: string) => /^(?:\(?\s*[a-zA-Z]{1,5}\s*\)|\d{1,2}\s*[.)]|q\.?\s*\d+|question\s+\d+)(?:\s|$)/i.test(l);
const cellsOf = (l: string) => l.split('\t').map((c) => c.trim());
/** A table row: three or more cells, and not a line of options "(A) …	(B) …" or of maths. */
function isTableRow(l: string): boolean {
  const c = cellsOf(l);
  if (c.length < 3) return false;
  // question lines with a label in the margin and marks at the right are not tables; table cells are short
  if (startsQuestion(c[0])) return false;
  if (c.some((x) => x.includes('\u25A1'))) return false; // unreadable maths, not a table
  if (c.some((x) => x.length > 40)) return false;
  if (c.slice(1).some((x) => /^\(?\s*[A-Ea-e]\s*[).]/.test(x))) return false;
  return true;
}
/** A row of a two-column table: two short cells, not a question with marks and not options. */
function isPairRow(l: string): boolean {
  const c = cellsOf(l);
  if (c.length !== 2 || c.some((x) => !x || x.length > 40 || x.includes('\u25A1'))) return false;
  if (startsQuestion(c[0]) || /^\(?\s*[A-Ea-e]\s*[).]/.test(c[1]) || /^\[\s*\d{1,2}\s*\]$/.test(c[1])) return false;
  return true;
}
const loose = (l: string) => !l.includes('\t') && l.length <= 40 && !l.includes('\u25A1') && !/^(?:\(?\s*[a-z]{1,4}\s*\)|\d{1,2}\s*[.)]|question\s+\d)/i.test(l);

/**
 * Tables come out of a PDF as rows of cells (tabs, from shared/pdf-lines.ts), with long first-column labels
 * wrapped onto lines of their own. Each table becomes one line a student can follow by ear:
 * "[Table: Substance: Lead, Aluminium. Specific heat capacity: Lead 0.031, Aluminium 0.21.]"
 */
export function rebuildTables(lines: string[]): { lines: string[]; count: number; unclear: number } {
  const out: string[] = [];
  let count = 0;
  let unclear = 0;
  for (let i = 0; i < lines.length; i++) {
    // two columns (often "match the following"): the columns may be separate lists, so reading them row by row
    // could suggest pairings that are really the answer. Marked for the supervisor instead.
    let pairs = i;
    while (pairs < lines.length && isPairRow(lines[pairs])) pairs++;
    if (pairs - i >= 3) {
      out.push(`[Unreadable table: ${lines.slice(i, pairs).map((l) => l.replace(/\t/g, ' | ')).join('. ')}]`);
      unclear++;
      i = pairs - 1;
      continue;
    }
    if (!isTableRow(lines[i])) {
      out.push(lines[i]);
      continue;
    }
    // the block: table rows, with up to two loose lines between or after them
    let end = i;
    for (let j = i + 1; j < lines.length; j++) {
      if (isTableRow(lines[j])) end = j;
      else if (loose(lines[j]) && j - end <= 2) continue;
      else break;
    }
    const block = lines.slice(i, end + 1);
    // loose lines just after the last row belong to it when its first cell is missing
    const width = cellsOf(lines[i]).length;
    let after = end + 1;
    while (after < lines.length && after <= end + 2 && loose(lines[after]) && cellsOf(lines[end]).length === width - 1) block.push(lines[after++]);
    const rowIdx = block.map((l, k) => (isTableRow(l) || (l.includes('\t') && cellsOf(l).length >= width - 1 && !startsQuestion(l) && !l.includes('\u25A1')) ? k : -1)).filter((k) => k >= 0);
    // a real table has a heading row with words in it
    const hasWords = cellsOf(lines[i]).filter((c) => /[A-Za-z]{2,}/.test(c)).length >= 2;
    if (rowIdx.length < 2 || !hasWords) {
      out.push(lines[i]);
      continue;
    }
    const rows = rowIdx.map((k) => cellsOf(block[k]));
    // each loose line joins the first cell of the nearest row that is missing one, else the row above it
    const extra = rows.map(() => ({ before: [] as string[], after: [] as string[] }));
    block.forEach((l, k) => {
      if (rowIdx.includes(k)) return;
      const missing = rowIdx.map((r, n) => ({ r, n })).filter(({ n }) => rows[n].length === width - 1);
      const near = (missing.length ? missing : rowIdx.map((r, n) => ({ r, n })).filter(({ r }) => r < k)).sort((a, b) => Math.abs(a.r - k) - Math.abs(b.r - k))[0];
      if (!near) return;
      (near.r > k ? extra[near.n].before : extra[near.n].after).push(l);
    });
    rows.forEach((r, n) => {
      const { before, after: aft } = extra[n];
      if (r.length === width - 1) r.unshift([...before, ...aft].join(' '));
      else if (before.length || aft.length) r[0] = [...before, r[0], ...aft].join(' ').trim();
    });
    const text = tableText(rows);
    if (text) {
      out.push(`[Table: ${text}]`);
      count++;
    } else {
      // not clean enough to read out as if it were right: keep the text, marked for the supervisor to rewrite
      out.push(`[Unreadable table: ${block.map((l) => l.replace(/\t/g, ', ')).join('. ')}]`);
      unclear++;
    }
    i = i + block.length - 1;
  }
  return { lines: out, count, unclear };
}

const BAD_CELL = /[�□]|[\uD835][\uDC00-\uDFFF]|^\(\s*\)$|^[-–—]{2,}$/;

/**
 * Read a table row by row: "Iron: Mass 5 g, Volume 2 cm3." when it has a heading row, else "Row 1: …". Empty when the
 * table is not clean: rows of different lengths, empty or unreadable cells. A wrong table read out confidently
 * is worse than none.
 */
function tableText(rows: string[][]): string {
  const [head, ...body] = rows;
  if (!body.length || body.some((r) => r.length !== head.length)) return '';
  if (rows.some((r, n) => r.some((c, j) => BAD_CELL.test(c) || (!c && !(n === 0 && j === 0))))) return '';
  // name values by their column only when the first row is clearly a heading: words only, over values with numbers
  const values = body.flatMap((r) => r.slice(1));
  const heading = head.slice(1).every((c) => /[A-Za-z]/.test(c) && !/\d/.test(c)) && values.filter((c) => /\d/.test(c)).length * 3 >= values.length;
  if (heading) {
    const first = head[0] ? `${head[0]}: ${head.slice(1).join(', ')}.` : `Columns: ${head.slice(1).join(', ')}.`;
    return [first, ...body.map((r) => `${r[0]}: ${head.slice(1).map((h, j) => `${h} ${r[j + 1]}`).join(', ')}.`)].join(' ');
  }
  // otherwise read it as printed, row by row
  return rows.map((r, n) => `Row ${n + 1}: ${r.filter(Boolean).join(', ')}.`).join(' ');
}

export function importPaper(pages: string[][]): ImportResult {
  const warnings: string[] = [];
  const all = pages.flat();
  const textChars = all.join('').replace(/\s/g, '').length;
  if (textChars < 80 * Math.max(1, pages.length) * 0.25) {
    return {
      text: '',
      mainNumbers: [],
      warnings: ['This file has little or no text in it; it is probably a scanned image. Type the questions, or use the AI prompt with a photo of the paper.'],
    };
  }

  // language: drop Devanagari and legacy-font lines from English papers; refuse papers that are mostly Hindi
  const hindiLines = all.filter((l) => DEVANAGARI.test(l) || unreadable(l)).length;
  const legacyLines = all.filter(looksLikeLegacyHindi).length;
  const english = all.filter((l) => !foreign(l) && (l.match(/[A-Za-z]{3,}/g)?.length ?? 0) >= 3).length;
  if (hindiLines + legacyLines > english * 2) {
    return {
      text: '',
      mainNumbers: [],
      warnings: [
        legacyLines > hindiLines
          ? 'This paper is mostly in Hindi typed in an old font (such as Kruti Dev); its text cannot be read reliably. Use the AI prompt, or type the questions.'
          : 'This paper is mostly in Hindi. Hindi text taken from PDFs is often jumbled, so it is not imported automatically. Use the AI prompt, or type the questions.',
      ],
    };
  }
  if (hindiLines + legacyLines > 0) warnings.push('Hindi lines were left out; only the English text was imported.');

  const tabled = rebuildTables(cleanLines(pages));
  const lines = tabled.lines;
  if (tabled.count)
    warnings.push(`${tabled.count} table${tabled.count === 1 ? ' was' : 's were'} rebuilt as text, written [Table: …]. Check ${tabled.count === 1 ? 'it' : 'them'} against the paper.`);
  if (tabled.unclear)
    warnings.push(`${tabled.unclear} table${tabled.unclear === 1 ? '' : 's'} could not be read reliably and ${tabled.unclear === 1 ? 'is' : 'are'} marked [Unreadable table: …]. Rewrite ${tabled.unclear === 1 ? 'it' : 'them'} from the paper.`);
  // text in other scripts drawn with fonts that have no character map comes out as punctuation and gaps
  const kept = lines.join('').replace(/\s/g, '');
  if ((kept.match(/[A-Za-z]/g)?.length ?? 0) < kept.length * 0.5)
    return {
      text: '',
      mainNumbers: [],
      warnings: ['Most of the text in this file is not in English or could not be read. Only English papers are imported automatically for now. Use the AI prompt, or type the questions.'],
    };
  const head = pages.flat().slice(0, 120);

  const result: ImportResult = {
    text: '',
    title: readTitle(lines),
    durationMin: readDuration(head),
    maxMarks: readMaxMarks(head),
    statedCount: readStatedCount(head),
    mainNumbers: [],
    warnings,
  };

  // ICSE prints "Question 1" as a heading; CBSE instructions say "Question 1 to 20 are…"
  const icse = lines.some((l) => /^question\s+1(?:\s*$|\s+(?!to\b|and\b|&)\S)/i.test(l));
  const boxed = lines.filter((l) => l.includes('□')).length;
  if (boxed > lines.length * 0.03)
    warnings.push('Some symbols (often in maths) could not be read and are shown as □. Check those questions against the paper, or use the AI prompt.');
  const mainRe = icse ? /^question\s+(\d{1,2})\b[.:]?\s*(.*)$/i : /^(?:q\.?\s*)?(\d{1,2})\s*[.)]\s*(.*)$/i;

  // start: after the last instruction block, at the first question 1 that is followed by a question 2
  let start = -1;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(mainRe);
    if (!m || Number(m[1]) !== 1) continue;
    const next = lines.slice(i + 1).findIndex((l) => Number(l.match(mainRe)?.[1]) === 2);
    if (next < 0) continue;
    // instructions are numbered too; a real question 1 is followed by question 2 only after some text
    const between = lines.slice(i + 1, i + 1 + next);
    const instructions = /instruction|candidates|question paper|answer(?:s)? (?:to|must|should)|marks are|section/i;
    if (!icse && instructions.test(lines[i]) ) continue;
    if (!icse && between.length === 0 && instructions.test(lines[i + 1] ?? '')) continue;
    start = i;
    if (icse) break;
    // CBSE: prefer a question 1 that comes after a SECTION A heading when there is one
    const sec = lines.findIndex((l) => /^section\s*[–-]?\s*a\b/i.test(l) && l.length < 60);
    if (sec >= 0 && sec > i) {
      const after = lines.slice(sec).findIndex((l) => Number(l.match(mainRe)?.[1]) === 1);
      if (after >= 0) start = sec + after;
    }
    break;
  }
  if (start < 0) {
    warnings.push('No numbered questions were found. Check that each question starts with its number, or use the AI prompt.');
    return result;
  }

  const mains: Main[] = [];
  let cur: Main | null = null;
  let skipping = false; // after a section heading, until the next question
  let shared: { from: number; to: number; options: string[] } | null = null;
  const sharedBlocks: { from: number; to: number; options: string[] }[] = [];
  let level1: LabelKind | null = null;
  let lastAt: (string | undefined)[] = [];
  let pendingOr = false;

  const curUnit = () => (cur && cur.units.length ? cur.units[cur.units.length - 1] : null);

  for (let i = start; i < lines.length; i++) {
    // "A) Oxygen" (how options are often typed in Word) is read like "(A) Oxygen"; "a) Oxygen" too, but only under
    // a stem that asks to choose ("a) Ice floats." under "Give reasons for the following" stays text, as before)
    const open: Main | null = cur;
    const lower: boolean = /^[a-e]\)\s/.test(lines[i]) && open !== null && open.units.every((u) => /^[a-e]$/.test(u.label) && !u.subs.length) && asksToChoose(open.stem.join(' ')) && optionLike([lines[i]]);
    const line: string = /^[A-E]\)\s+\S/.test(lines[i]) || lower ? lines[i].replace(/^([A-Ea-e])\)\s+/, '($1) ') : lines[i];
    const mm = line.match(mainRe);
    const n = mm ? Number(mm[1]) : NaN;
    if (mm && (!cur || n === cur.n + 1 || (n === cur.n && cur.stem.join(' ').length < 25 && cur.units.length === 0))) {
      if (cur && n === cur.n) mains.pop(); // a question printed twice around a figure: keep the later copy
      cur = { n, stem: [], units: [], stemOptions: [], orNext: false };
      mains.push(cur);
      skipping = false;
      shared = null;
      level1 = null;
      lastAt = [];
      pendingOr = false;
      if (mm[2]) i--, lines[i + 1] = mm[2]; // handle the rest of the line below
      else continue;
      continue;
    }
    if (!cur) continue;
    if (/^section\s*[–-]?\s*[a-f]\b/i.test(line) && line.length < 70) {
      skipping = true;
      continue;
    }
    if (skipping) continue;
    if (/^\(\s*attempt (?:all|any)\b.*\)?$/i.test(line) || /^attempt (?:all|any) .*(?:section|questions)\.?\)?$/i.test(line)) continue;
    const sh = line.match(/^for questions?\s*(?:number|nos?\.?|numbers)?\s*(\d{1,2})\s*(?:and|to|&|–|-)\s*(\d{1,2})\b/i);
    if (sh) {
      shared = { from: Number(sh[1]), to: Number(sh[2]), options: [] };
      sharedBlocks.push(shared);
      continue;
    }
    if (OR_RE.test(line)) {
      pendingOr = true;
      continue;
    }

    // options in capitals: (A) … (B) … — always options
    if (/^\(\s*[A-E]\s*\)\s/.test(line)) {
      const opts = splitUpperOptions(line);
      const target = shared ? shared.options : (curUnit()?.options ?? cur.stemOptions);
      target.push(...opts);
      continue;
    }
    // "(a) 5 (b) 6 (c) 7 (d) 8" on one line: short options in lower case, not parts to answer
    const above = curUnit() ? joinLines(curUnit()!.head) : cur.stem.join(' ');
    if (/^\(\s*a\s*\)\s/.test(line) && /\s\(\s*b\s*\)\s/.test(line) && /\s\(\s*c\s*\)\s/.test(line) && asksToChoose(above)) {
      const opts = splitUpperOptions(line);
      if (opts.length >= 3 && optionLike(opts)) {
        (shared ? shared.options : (curUnit()?.options ?? cur.stemOptions)).push(...opts);
        continue;
      }
    }
    if (shared) {
      // continuation of a long shared option
      if (shared.options.length) shared.options[shared.options.length - 1] += ' ' + line;
      continue;
    }

    const [labels, rest] = peelLabels(line);
    if (labels.length) {
      const kinds = labels.map((l, d) => labelKind(l, lastAt[d]));
      if (kinds[0] && !level1) level1 = kinds[0];
      if (kinds[0] && kinds[0] === level1) {
        cur.units.push({ label: labels[0], head: [], subs: [], options: [], orBefore: pendingOr });
        pendingOr = false;
        lastAt = [labels[0]];
        const u = curUnit()!;
        if (labels.length > 1) {
          u.subs.push({ labels: labels.slice(1), lines: [rest] });
          lastAt[1] = labels[1];
        } else u.head.push(rest);
        continue;
      }
      const u = curUnit();
      if (u) {
        if (pendingOr) {
          u.subs.push({ labels: ['OR'], lines: [] });
          pendingOr = false;
        }
        u.subs.push({ labels, lines: [rest] });
        lastAt[1] = labels[0];
        continue;
      }
      // labelled lines before any depth-one unit: treat as part of the stem
      cur.stem.push(line);
      continue;
    }

    // plain text
    const u = curUnit();
    if (pendingOr) {
      // "27. … OR …" with no labels: the alternative becomes its own unit
      cur.units.length === 0 && cur.stem.length && cur.units.push({ label: '', head: cur.stem.splice(0), subs: [], options: cur.stemOptions.splice(0), orBefore: false });
      cur.units.push({ label: '', head: [line], subs: [], options: [], orBefore: true });
      pendingOr = false;
      continue;
    }
    if (u) {
      if (u.options.length) u.options[u.options.length - 1] += ' ' + line;
      else if (u.subs.length) u.subs[u.subs.length - 1].lines.push(line);
      else u.head.push(line);
    } else if (cur.stemOptions.length) cur.stemOptions[cur.stemOptions.length - 1] += ' ' + line;
    else cur.stem.push(line);
  }

  result.mainNumbers = mains.map((m) => m.n);

  // shared options (CBSE assertion–reason codes given once for several questions)
  for (const b of sharedBlocks)
    for (const m of mains) if (m.n >= b.from && m.n <= b.to && !m.stemOptions.length && !m.units.length) m.stemOptions = [...b.options];

  // emit
  const out: string[] = [];
  for (const m of mains) {
    // parts that are really one question: a list of items under a stem that carries the marks ("dispose of the
    // following wastes: (i) kitchen waste (ii) …"), or parts whose marks are printed once, after the last part
    const own = m.units.map((u) => unitMarks(u, icse));
    const stemHasMarks = m.stem.some((l) => takeMarks(l, !icse)[0] !== undefined);
    const noOptions = m.units.every((u) => !u.options.length) && !m.stemOptions.length;
    const noOr = m.units.every((u) => !u.orBefore);
    const itemList = stemHasMarks && own.every((x) => x === undefined) && m.units.every((u) => !u.subs.length) && !CHOICE_STEM.test(m.stem.join(' ')) && m.units.every((u) => joinLines([...u.head, ...u.subs.flatMap((x) => x.lines)]).length < 100);
    const marksAtEnd = m.units.length >= 2 && own.slice(0, -1).every((x) => x === undefined) && own[own.length - 1] !== undefined && !stemHasMarks;
    // a question whose depth-one parts are really options (a)–(d): checked first when the stem asks to choose,
    // so short options under a stem with its marks ("Which gas…? (1 mark)  (a) Oxygen …") are not merged as a list
    if (stemHasMarks && asksToChoose(m.stem.join(' ')) && aToD(m.units, icse) && optionLike(m.units.map((u) => joinLines(u.head)))) {
      m.stemOptions = m.units.map((u) => joinLines(u.head));
      m.units = [];
    }
    if (m.units.length && noOptions && noOr && (itemList || marksAtEnd)) {
      m.stem.push(...m.units.map((u) => `(${u.label}) ${[...u.head, ...u.subs.map((x) => `${x.labels.map((y) => `(${y})`).join(' ')} ${x.lines.join(' ')}`)].join(' ')}`));
      m.units = [];
    }
    // statements (i)–(iv) inside a multiple-choice question: "Which of these are correct? (i) … (iv) …  (A) (i) and (ii)"
    const lastU = m.units[m.units.length - 1];
    if (m.units.length && lastU.options.length && m.units.slice(0, -1).every((u) => !u.options.length) && m.units.every((u) => unitMarks(u, icse) === undefined)) {
      m.stem.push(...m.units.map((u) => `(${u.label}) ${joinLines([...u.head, ...u.subs.map((x) => joinLines(x.lines))])}`));
      m.stemOptions = lastU.options;
      m.units = [];
    }
    // a question whose depth-one parts are really options (a)–(d)
    if (aToD(m.units, icse)) {
      m.stemOptions = m.units.map((u) => joinLines(u.head));
      m.units = [];
    }

    let stemMarks: number | undefined;
    const stem = m.stem.map((l) => {
      const [mk, t] = takeMarks(l, !icse);
      if (mk !== undefined) stemMarks = mk;
      return t;
    });
    // exam-hall instructions in the stem are not part of the question
    const stemText = joinLines(stem)
      .replace(/\(\s*do not (?:copy|spend)[^)]*\)/gi, '')
      .replace(/choose the correct answers? to the questions from the given options\.?/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const anyOne = CHOICE_STEM.test(stemText);

    if (!m.units.length) {
      out.push(line(String(m.n), stemText, stemMarks, m.stemOptions));
      continue;
    }
    const units = m.units;
    // "any one of the following": each choice carries the full marks
    const each = anyOne && stemMarks ? stemMarks : stemMarks && units.every((u) => unitMarks(u, icse) === undefined) && stemMarks % units.length === 0 ? stemMarks / units.length : undefined;
    units.forEach((u, k) => {
      let marks: number | undefined;
      const headLines = u.head.map((l) => {
        const [mk, t] = takeMarks(l, !icse);
        if (mk !== undefined && marks === undefined) marks = mk;
        return t;
      });
      // options in lower case: (a) (b) (c) (d) under an MCQ part
      let options = u.options.map((o) => o.trim());
      let subs = u.subs;
      if (!options.length && subs.length >= 4 && subs.slice(0, 4).every((s, j) => s.labels[0] === String.fromCharCode(97 + j))) {
        const texts = subs.map((s) => joinLines(s.lines));
        if (subs.every((s, j) => s.labels.length === 1 && s.labels[0] === String.fromCharCode(97 + j)) && texts.every((t) => t.length < 160 && !/\?\s*$/.test(t))) {
          options = texts;
          subs = [];
        }
      }
      const subText = subs
        .map((s) => {
          const t = joinLines(
            s.lines.map((l) => {
              const [mk, x] = takeMarks(l, !icse);
              if (mk !== undefined) marks = (marks ?? 0) + mk;
              return x;
            }),
          );
          return s.labels[0] === 'OR' ? 'OR' : `${s.labels.map((x) => `(${x})`).join(' ')} ${t}`.trim();
        })
        .join(' ');
      let text = joinLines([...(k === 0 && stemText ? [stemText] : []), ...headLines, ...(subText ? [subText] : [])]);
      if (marks === undefined) marks = each ?? (units.length === 1 ? stemMarks : undefined);
      // "(c) (i) … OR (c) (ii) …": the same part label twice, told apart by the label after it
      const twin = units.some((v, j) => j !== k && v.label === u.label && u.label);
      const sub = twin && u.subs[0] && !u.head.join('').trim() ? u.subs[0].labels[0] : '';
      if (sub) text = text.replace(new RegExp(`^\\(${sub}\\)\\s*`), '');
      const label = u.label ? `${m.n}(${u.label})${sub ? `(${sub})` : ''}` : String(m.n);
      if (u.orBefore || (anyOne && k > 0)) out.push('OR');
      out.push(line(label, text, marks, options, wordLimit(stemText)));
    });
  }
  result.text = out.join('\n');

  // checks against what the paper says about itself
  const expected = result.statedCount;
  const found = mains.map((m) => m.n);
  const gaps = found.length ? found[found.length - 1] - found.length : 0;
  if (expected && found[found.length - 1] !== expected)
    warnings.push(`The paper says it has ${expected} questions; ${found.length ? `questions 1 to ${found[found.length - 1]} were found` : 'none were found'}. Check for missing questions.`);
  else if (gaps > 0) warnings.push('Some question numbers are missing. Check the questions below against the paper.');
  return result;
}

/**
 * A stem that asks the student to pick one answer ("Which gas…?", "Choose the correct option"), so short lettered
 * lines under it are options. Not one that asks for each item ("the following", "each", "any two").
 */
export function asksToChoose(stem: string): boolean {
  // only the stem's last sentence: "which" inside a passage, or "the questions which follow", is not a choice
  const bare = stem.trim().replace(/\s*[([]\s*\d+[^)\]]*[)\]]\s*$|\s+\d{1,2}\s*$/, ''); // marks at the end
  const last = bare.split(/(?<=[.!?:])\s+(?=[A-Z0-9(])/).pop() ?? '';
  if (CHOICE_STEM.test(last) || /\b(?:each|any\s+(?:two|three|four|five|\d))\b/i.test(last)) return false;
  // "Which of the following is …?" chooses; "Name / Explain / Answer the following" does not
  if (/\bthe following\b/i.test(last) && !/\bwhich\s+(?:one\s+)?of\s+the\s+following\b|\bthe following\b[^.]*\?\s*(?:[([][^)\]]*[)\]])?\s*\d{0,2}\s*$/i.test(last)) return false;
  return /\?\s*(?:[([]\s*\d+[^)\]]*[)\]])?\s*\d{0,2}\s*$/.test(last) || /\b(?:which|choose|select|correct (?:option|answer)|odd one|pick)\b/i.test(last);
}

/** Lines that read as answers to pick from, not tasks to do: short, no question mark, no instruction or riddle. */
export function optionLike(items: string[]): boolean {
  return items.every((o) => {
    const x = o.replace(/^\(?\s*[A-Ea-e]\s*\)\s*/, '').trim();
    return x.length > 0 && x.length <= 40 && !/[?.]\s*$/.test(x) &&
      !/^(?:define|explain|state|describe|write|name|give|list|what|why|how|where|when|who|draw|calculate|find|identify|suggest|mention|i am|i have)\b/i.test(x);
  });
}

/** Four or more short depth-one parts labelled (a), (b), (c), (d)… with no marks of their own: options. */
function aToD(units: Unit[], icse: boolean): boolean {
  return units.length >= 4 && units.every((u, k) => u.label === String.fromCharCode(97 + k) && !u.subs.length && !u.options.length && joinLines(u.head).length < 160 && !takeMarks(joinLines(u.head), !icse)[0]);
}

function unitMarks(u: Unit, icse: boolean): number | undefined {
  let total: number | undefined;
  for (const l of [...u.head, ...u.subs.flatMap((x) => x.lines)]) {
    const [mk] = takeMarks(l, !icse);
    if (mk !== undefined) total = (total ?? 0) + mk;
  }
  return total;
}

/** One question in the paste format, with its options on the lines below. */
function wordLimit(t: string): number | undefined {
  const words = t.match(/\b(\d{2,3})\s*(?:[-–]|to)\s*(\d{2,3})\s*words\b/i) ?? t.match(/\b(?:in\s+)?(?:about|approximately|around|within|not more than)\s+(\d{2,3})\s+words\b/i);
  return words ? Number(words[2] ?? words[1]) : undefined;
}

function line(label: string, text: string, marks: number | undefined, options: string[], stemLimit?: number): string {
  options = options.map((o) => o.replace(/\s+/g, ' ').trim());
  const t = text.replace(/\s+/g, ' ').replace(/\s*\(\s*\d+\s*marks?\s*\)\s*$/i, '').replace(/\s*options\s*:?\s*$/i, '').trim() || '(no text found)';
  const limit = wordLimit(t) ?? stemLimit;
  const meta = marks !== undefined || limit ? ` (${[marks !== undefined ? `${marks} mark${marks === 1 ? '' : 's'}` : '', limit ? `${limit} words` : ''].filter(Boolean).join(', ')})` : '';
  const head = `${label}. ${t}${meta}`;
  return [head, ...options.map((o, i) => `${String.fromCharCode(65 + i)}) ${o}`)].join('\n');
}
