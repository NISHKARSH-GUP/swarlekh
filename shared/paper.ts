// Parse a pasted block of questions: one per line. Optional marks and word limit at the end:
//   "Describe photosynthesis. (5 marks, 120 words)"   "Describe photosynthesis | 5 | 120"   "1. Define a cell [2]"
import type { Question } from './types';
import { detectKind, optionLine } from './objective';

/**
 * Question types are read from the text (shared/objective.ts): "True or false: …", blanks written as ____, and
 * multiple choice as a question line followed by option lines "A) …", "B) …".
 */
export function parseQuestions(block: string): Question[] {
  const lines = block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // option lines belong to the question above them
  const groups: { line: string; options: string[] }[] = [];
  for (const l of lines) {
    const opt = optionLine(l);
    const last = groups[groups.length - 1];
    if (opt && last && opt[0] === last.options.length) last.options.push(opt[1]);
    else groups.push({ line: l, options: [] });
  }
  return groups.map(({ line, options }, i) => {
    const q = parseLine(line, i);
    if (options.length >= 2) return { ...q, kind: 'mcq' as const, options };
    const k = detectKind(q.text);
    return k.kind === 'written' ? q : { ...q, kind: k.kind, text: k.text };
  });
}

function parseLine(line: string, i: number): Question {
  let text = line.replace(/^(?:q(?:uestion)?\s*)?\d+\s*[.):-]\s*/i, '');
  let marks = 1;
  let wordLimit: number | undefined;
  const pipe = text.split('|').map((x) => x.trim());
  if (pipe.length > 1) {
    text = pipe[0];
    if (/^\d+$/.test(pipe[1] ?? '')) marks = Number(pipe[1]);
    if (/^\d+$/.test(pipe[2] ?? '')) wordLimit = Number(pipe[2]);
  } else {
    const m = text.match(/[([]\s*(\d+)\s*(?:marks?)?\s*(?:[,;]\s*(\d+)\s*words?)?\s*[)\]]\s*$/i);
    if (m) {
      marks = Number(m[1]);
      if (m[2]) wordLimit = Number(m[2]);
      text = text.slice(0, m.index).trim();
    }
  }
  return { id: `q${i + 1}`, number: i + 1, text, marks, ...(wordLimit ? { wordLimit } : {}) };
}
