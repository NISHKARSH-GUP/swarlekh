// Things a supervisor should check before saving a paper, whether it was uploaded, pasted from an AI assistant or
// typed. Each warning names what to look at; none of them blocks saving.
import type { Question } from './types';
import { kindOf } from './objective';

const FIGURE = /\b(?:figure|fig\.|diagram|graph|map|picture|image|photograph|table|chart|shown (?:below|above|alongside)|given (?:below|above)|following (?:figure|diagram|table))\b/i;

export function questionWarnings(q: Question): string[] {
  const w: string[] = [];
  const t = q.text.trim();
  if (t.length < 12 || /^\(no text found\)$/.test(t)) w.push('Very little text was found for this question.');
  if (t.includes('□') || (q.options ?? []).some((o) => o.includes('□'))) w.push('Some symbols could not be read (shown as □). Write them in words.');
  if (FIGURE.test(t)) w.push('Mentions a figure, table or picture the student cannot see. Describe it in words in the question.');
  if (kindOf(q) === 'mcq' && (q.options?.length ?? 0) < 3) w.push(`Only ${q.options?.length ?? 0} options were found.`);
  if (kindOf(q) === 'mcq' && (q.options ?? []).some((o) => !o.trim())) w.push('One of the options is empty.');
  if (/\bsection\s+[a-e]\b/i.test(t) && t.length < 80) w.push('This looks like a section heading, not a question.');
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
