// Things a supervisor should check before saving a paper, whether it was uploaded, pasted from an AI assistant or
// typed. Each warning names what to look at; none of them blocks saving.
import type { Question } from './types';
import { kindOf } from './objective';
import { asksToChoose, optionLike } from './import';

// A picture is mentioned outright, or a graph, table, chart or map is pointed at ("the graph given below",
// "the following table"). "A graph is plotted with load on the Y-axis" describes it in words and is not flagged.
const FIGURE = /\b(?:figure|fig\.|diagram|picture|image|photograph)\b|\b(?:given|shown|following|below|above|adjacent|accompanying)\s+(?:\w+\s+){0,2}(?:graph|table|chart|map)s?\b|\b(?:graph|table|chart|map)s?\s+(?:\w+\s+){0,2}(?:given|shown|below|above|alongside)\b/i;

/** `all` and `i` (as from questions.map) let a warning look at the next question. */
export function questionWarnings(q: Question, i?: number, all?: readonly Question[]): string[] {
  const w: string[] = [];
  const t = q.text.trim();
  if (t.length < 12 || /^\(no text found\)$/.test(t)) w.push('Very little text was found for this question.');
  if (t.includes('□') || (q.options ?? []).some((o) => o.includes('□'))) w.push('Some symbols could not be read (shown as □). Write them in words.');
  // "Draw a ray diagram" asks for a drawing; it does not point at one
  if (/\[unreadable table:/i.test(t)) w.push('A table here could not be read reliably. Rewrite it from the paper as [Table: …], row by row.');
  const described = /\[\s*(?:figure|fig\.|diagram|table|graph|chart|picture|map|image|photograph)\s*:/i.test(t);
  if (!described && FIGURE.test(t.replace(/\bdraw\w*\s+(?:\w+\s+){0,3}(?:diagram|figure|graph|picture)s?\b/gi, ''))) w.push('Mentions a figure, table or picture the student cannot see. Describe it in words in the question, for example [Figure: …].');
  if (kindOf(q) === 'mcq' && (q.options?.length ?? 0) < 3) w.push(`Only ${q.options?.length ?? 0} options were found.`);
  if (kindOf(q) === 'mcq' && (q.options ?? []).some((o) => !o.trim())) w.push('One of the options is empty.');
  // "(a) Define velocity. (b) Define acceleration." under a heading reads as options, but they are parts to answer
  const partLike = (q.options ?? []).filter((o) => /\?\s*$/.test(o) || /^(?:define|explain|state|describe|write|name|give|list|what|why|how|draw|calculate|find|discuss|compare|distinguish|mention)\b/i.test(o.trim())).length;
  if (kindOf(q) === 'mcq' && partLike >= 2)
    w.push('This was read as multiple choice, but its options look like parts to answer. If so, write each part as its own question, for example 2(a), 2(b), with its marks.');
  if (/\bsection\s+[a-e]\b/i.test(t) && t.length < 80) w.push('This looks like a section heading, not a question.');
  // "Answer the following:" with the parts below it as their own questions: the heading is not a question
  const next = i !== undefined ? all?.[i + 1] : undefined;
  if (kindOf(q) === 'written' && /:\s*$/.test(t) && t.length < 120 && next && /^\(?[a-h]\)/i.test(next.text.trim()))
    w.push('This looks like a heading for the parts below it, not a question. Put it at the start of the first part and number the parts, for example 1(a), 1(b).');
  // options run together inside a written question ("Which gas…? (a) Oxygen (b) Carbon dioxide (c) …"): probably
  // multiple choice. Only when the text asks to choose and the items are short answers, not parts to write about.
  if (kindOf(q) === 'written') {
    const at = t.search(/(?:^|\s)\(?[Aa]\)\s/);
    const stem = at > 0 ? t.slice(0, at) : '';
    const items = at > 0 ? t.slice(at).split(/\s*\(?[A-Ea-e]\)\s+/).filter(Boolean) : [];
    const choosing = asksToChoose(stem);
    const short = items.length >= 3 && optionLike(items);
    if (choosing && short)
      w.push('This looks like multiple choice with the options run into the question. If it is, put each option on its own line, A) to D). If these are parts to answer, number them 1(a), 1(b) instead.');
  }
  // an option that ends in marks or a heading ("D) Composting PART II (50 Marks)") picked up text from the paper
  if (kindOf(q) === 'mcq' && (q.options ?? []).some((o) => /[([]\s*\d+\s*(?:marks?|अंक)\s*[)\]]\s*$|\b(?:part|section)\s+(?:[ivx]+|[a-e]|\d+)\b/i.test(o)))
    w.push('An option ends with marks or a section heading taken from the paper. Remove it from the option.');
  if (t.length > 1500) w.push('This is very long. If it contains several questions, split them.');
  return w;
}

/** Warnings about the paper as a whole. */
export function paperWarnings(questions: Question[], maxMarks?: number): string[] {
  const w: string[] = [];
  if (maxMarks) {
    // count one question per choice group
    const seen = new Set<string>();
    let total = 0;
    for (const q of questions) {
      if (q.choiceGroup) {
        if (seen.has(q.choiceGroup)) continue;
        seen.add(q.choiceGroup);
      }
      total += q.marks;
    }
    if (total !== maxMarks)
      w.push(`The marks add up to ${total}; the paper says ${maxMarks}. This is expected when students choose some questions (for example "attempt any four"); otherwise check the marks.`);
  }
  return w;
}
