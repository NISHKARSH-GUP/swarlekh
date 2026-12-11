// Internal choice ("OR"): questions that share a choice group are alternatives, and only one of them is marked.
// The student may answer either; nothing is ever deleted. Which one counts is decided by, in order:
//   1. the student's explicit choice ("mark question 6"), kept in session.choices and in the answer record;
//   2. otherwise, the only alternative with an answer;
//   3. otherwise (both answered, no choice made) the examiner decides, and the sheet says so (DECISIONS #47).
import type { Answer, Question } from './types';
import { isAnswered } from './objective';

type Answers = Record<string, Answer | undefined>;
type Choices = Record<string, string> | undefined;

export const alternativesOf = (questions: Question[], q: Question): Question[] =>
  q.choiceGroup ? questions.filter((o) => o.choiceGroup === q.choiceGroup && o.id !== q.id) : [];

export type ChoiceStatus =
  | 'single' // not part of a choice
  | 'open' // a choice, nothing answered yet
  | 'chosen' // the student chose this one
  | 'not_chosen' // the student chose another one
  | 'only_answered' // no choice made; this is the only alternative answered, so it counts
  | 'other_answered' // no choice made; another alternative is answered and this one is not
  | 'undecided'; // no choice made; several alternatives answered

export function choiceStatus(questions: Question[], answers: Answers, choices: Choices, q: Question): ChoiceStatus {
  if (!q.choiceGroup) return 'single';
  const chosen = choices?.[q.choiceGroup];
  if (chosen && questions.some((o) => o.id === chosen && o.choiceGroup === q.choiceGroup)) return chosen === q.id ? 'chosen' : 'not_chosen';
  const group = questions.filter((o) => o.choiceGroup === q.choiceGroup);
  const answered = group.filter((o) => isAnswered(o, answers[o.id]));
  if (answered.length === 0) return 'open';
  if (answered.length > 1) return isAnswered(q, answers[q.id]) ? 'undecided' : 'other_answered';
  return answered[0].id === q.id ? 'only_answered' : 'other_answered';
}

/** The units a student answers: each question on its own, each choice group once. */
export function units(questions: Question[]): Question[][] {
  const out: Question[][] = [];
  const seen = new Map<string, Question[]>();
  for (const q of questions) {
    if (!q.choiceGroup) out.push([q]);
    else if (seen.has(q.choiceGroup)) seen.get(q.choiceGroup)!.push(q);
    else {
      const g = [q];
      seen.set(q.choiceGroup, g);
      out.push(g);
    }
  }
  return out;
}

/** How many units have an answer (a choice group counts once, if any alternative is answered). */
export const unitsAnswered = (questions: Question[], answers: Answers): number =>
  units(questions).filter((u) => u.some((q) => isAnswered(q, answers[q.id]))).length;

/** Units with no answer, named for speech: ["3", "5 or 6"]. */
export const unansweredUnits = (questions: Question[], answers: Answers): string[] =>
  units(questions)
    .filter((u) => !u.some((q) => isAnswered(q, answers[q.id])))
    .map((u) => u.map((q) => q.number).join(' or '));

/** "question 2 and question 3", "question 2, question 3 and question 4". */
export function questionList(nums: (number | string)[], last = 'and'): string {
  const qs = nums.map((n) => `question ${n}`);
  return qs.length < 2 ? qs.join('') : `${qs.slice(0, -1).join(', ')} ${last} ${qs[qs.length - 1]}`;
}

/** Things to settle before submitting: several alternatives answered with no choice, or a chosen one left empty. */
export function choiceProblems(questions: Question[], answers: Answers, choices: Choices): string[] {
  const out: string[] = [];
  for (const u of units(questions)) {
    if (u.length < 2) continue;
    const answered = u.filter((q) => isAnswered(q, answers[q.id]));
    const done = answered.map((q) => q.number);
    const chosen = u.find((q) => choices?.[q.choiceGroup!] === q.id);
    if (chosen && !isAnswered(chosen, answers[chosen.id]) && answered.length)
      out.push(`You chose question ${chosen.number} to be marked, but it has no answer. ${questionList(done).replace(/^q/, 'Q')} ${done.length > 1 ? 'have' : 'has'} one.`);
    else if (!chosen && answered.length > 1)
      out.push(`You answered ${done.length === 2 ? 'both ' : ''}${questionList(done)}, and only one will be marked. To choose, hold C and say mark question ${done[0]} or mark question ${done[1]}. If you do not choose, the examiner decides.`);
  }
  return out;
}

/** A sentence for the student about where this question stands in its choice; empty when there is nothing to say. */
export function choiceNote(questions: Question[], answers: Answers, choices: Choices, q: Question): string {
  const alts = alternativesOf(questions, q);
  const pair = alts.length === 1;
  const answeredOthers = alts.filter((o) => isAnswered(o, answers[o.id])).map((o) => o.number);
  const chosen = alts.find((o) => choices?.[q.choiceGroup!] === o.id);
  switch (choiceStatus(questions, answers, choices, q)) {
    case 'chosen':
      return 'You chose this question to be marked.';
    case 'not_chosen':
      return `You chose question ${chosen?.number ?? alts[0].number} to be marked, not this one.`;
    case 'other_answered':
      return `You have already answered ${questionList(answeredOthers)}, ${pair ? 'the other choice' : answeredOthers.length > 1 ? 'other choices' : 'another choice'}. Only one of them will be marked.`;
    case 'undecided':
      return `You have answered ${pair ? 'both ' : ''}this and ${questionList(answeredOthers)}. Only one will be marked. To choose, hold C and say mark question ${q.number}, or mark question ${answeredOthers[0]}.`;
    default:
      return '';
  }
}
