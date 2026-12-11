// What the student hears when a question is read out. Shared so the supervisor's Listen button plays exactly this.
import type { Answer, Question } from './types';
import { blankCount, fillSentence, kindOf, optionLetter } from './objective';
import { spokenLabel } from './paper';
import { forSpeech } from './speech-text';
import { choiceNote } from './choice';

/** With the session's answers and choices, a question in a choice also says where the student stands. */
export interface DescribeContext {
  answers: Record<string, Answer | undefined>;
  choices?: Record<string, string>;
}

export function describeQuestion(questions: Question[], i: number, ctx?: DescribeContext): string {
  const q = questions[i];
  const note = ctx ? choiceNote(questions, ctx.answers, ctx.choices, q) : '';
  const marks = `It carries ${q.marks} mark${q.marks === 1 ? '' : 's'}`;
  const others = q.choiceGroup ? questions.filter((o) => o.choiceGroup === q.choiceGroup && o !== q).map((o) => o.number) : [];
  const head =
    `Question ${q.number} of ${questions.length}.` +
    (q.label ? ` On the paper, question ${spokenLabel(q.label)}.` : '') +
    (others.length ? ` Answer either this or question ${others.join(' or ')}.` : '') +
    (note ? ` ${note}` : '');
  // symbols and units are spelt out for the voice (shared/speech-text.ts)
  const end = (s: string) => {
    const t = forSpeech(s);
    return /[.?!।]$/.test(t) ? t : `${t}.`;
  };
  switch (kindOf(q)) {
    case 'true_false':
      return `${head} True or false. ${marks}. ${end(q.text)} Press Space and say true or false.`;
    case 'mcq': {
      const opts = (q.options ?? []).map((o, k) => `Option ${optionLetter(k)}: ${end(o)}`).join(' ');
      const letters = (q.options ?? []).map((_, k) => optionLetter(k));
      return `${head} Multiple choice. ${marks}. ${end(q.text)} ${opts} Press Space and say the option, for example option ${letters[0]}.`;
    }
    case 'fill_blank': {
      const n = blankCount(q);
      return `${head} Fill in the blank${n > 1 ? 's' : ''}. ${marks}. ${end(fillSentence(q))} Press Space and say the word${n > 1 ? 's for blank 1. Say blank 2 with C held to move to another blank' : ''}.`;
    }
    default: {
      const limit = q.wordLimit ? `, and you should write about ${q.wordLimit} words` : '';
      return `${head} ${marks}${limit}. ${forSpeech(q.text)}`;
    }
  }
}
