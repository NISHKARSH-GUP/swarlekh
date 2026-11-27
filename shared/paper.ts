// Parse a pasted block of questions: one per line. Optional marks and word limit at the end:
//   "Describe photosynthesis. (5 marks, 120 words)"   "Describe photosynthesis | 5 | 120"   "1. Define a cell [2]"
import type { Question } from './types';

export function parseQuestions(block: string): Question[] {
  return block
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line, i) => {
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
    });
}
