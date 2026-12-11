// Internal choice ("OR"): reading, choosing, counting, submitting, and the answer record (DECISIONS #47).
import { describe, it, expect } from 'vitest';
import { Engine } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { parseQuestions } from '../../shared/paper';
import { matchCommand } from '../../shared/commands';
import { verifyAudit, recordSubmit, recordChoice } from '../../shared/audit';
import { choiceStatus, choiceProblems, unansweredUnits, units, unitsAnswered } from '../../shared/choice';
import { summarise } from '../../shared/summary';
import { roomSummary } from '../../shared/room';
import type { Answer, Paper, SessionState } from '../../shared/types';

const PAPER: Paper = {
  id: 'choice', title: 'Choice paper', language: 'en-IN', durationMin: 30, extraTimeMin: 0,
  questions: parseQuestions(
    ['1. Define force. (2 marks)', '2(a). Explain why ice floats. (3 marks)', 'OR', '2(b). Explain why metals conduct heat. (3 marks)', '3. Define work. (2 marks)'].join('\n'),
  ),
};
const [Q1, QA, QB, Q3] = PAPER.questions;
const text = (t: string): Answer => ({ sentences: [{ id: t, parts: [{ pieceId: null, text: t }] }] }) as Answer;
const fresh = (): SessionState => ({ id: 's', paperId: PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });

function make() {
  return new Engine({ paper: PAPER, session: fresh(), stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true });
}
const said = (e: Engine) => e.captions.at(-1)!.text;

describe('choice state', () => {
  it('follows the explicit choice first, then the only answer, else leaves it to the examiner', () => {
    const qs = PAPER.questions;
    expect(choiceStatus(qs, {}, undefined, Q1)).toBe('single');
    expect(choiceStatus(qs, {}, undefined, QA)).toBe('open');
    expect(choiceStatus(qs, { [QA.id]: text('Ice is lighter.') }, undefined, QA)).toBe('only_answered');
    expect(choiceStatus(qs, { [QA.id]: text('Ice is lighter.') }, undefined, QB)).toBe('other_answered');
    const both = { [QA.id]: text('a'), [QB.id]: text('b') };
    expect(choiceStatus(qs, both, undefined, QA)).toBe('undecided');
    expect(choiceStatus(qs, both, { [QA.choiceGroup!]: QB.id }, QA)).toBe('not_chosen');
    expect(choiceStatus(qs, both, { [QA.choiceGroup!]: QB.id }, QB)).toBe('chosen');
    // a stale choice naming a question outside the group is ignored
    expect(choiceStatus(qs, both, { [QA.choiceGroup!]: Q1.id }, QA)).toBe('undecided');
  });

  it('counts a choice once, as answered when either alternative is', () => {
    const qs = PAPER.questions;
    expect(units(qs).map((u) => u.map((q) => q.number))).toEqual([[1], [2, 3], [4]]);
    expect(unitsAnswered(qs, { [QB.id]: text('b') })).toBe(1);
    expect(unansweredUnits(qs, {})).toEqual(['1', '2 or 3', '4']);
    expect(unansweredUnits(qs, { [QB.id]: text('b') })).toEqual(['1', '4']);
  });

  it('names what to settle before submitting', () => {
    const qs = PAPER.questions;
    const both = { [QA.id]: text('a'), [QB.id]: text('b') };
    expect(choiceProblems(qs, both, undefined)[0]).toMatch(/^You answered both question 2 and question 3, and only one will be marked\./);
    expect(choiceProblems(qs, both, { [QA.choiceGroup!]: QA.id })).toEqual([]);
    expect(choiceProblems(qs, { [QB.id]: text('b') }, { [QA.choiceGroup!]: QA.id })).toEqual(['You chose question 2 to be marked, but it has no answer. Question 3 has one.']);
    expect(choiceProblems(qs, { [QB.id]: text('b') }, undefined)).toEqual([]);
  });

  it('counts choices once in the summary and the exam room', () => {
    const s = { ...fresh(), answers: { [QA.id]: text('a'), [QB.id]: text('b') } };
    expect(summarise(PAPER, s)).toMatchObject({ questionsAnswered: 1, questions: 3 });
    expect(roomSummary(PAPER, s, 0)).toMatchObject({ questions: 4, toAnswer: 3, answered: 1 });
  });
});

describe('choose command', () => {
  it.each([
    ['Mark question 3.', 3], ['Choose question three.', 3], ['Select question 2 please.', 2], ['प्रश्न 3 चुनो।', 3], ['प्रश्न 3 चुनिए।', 3],
    ['मार्क क्वेश्चन 3।', 3], ['चूज़ क्वेश्चन 6', 6],
  ])('%s', (heard, n) => expect(matchCommand(heard)).toMatchObject({ ok: true, intent: { type: 'choose_question', n } }));
  it('also chooses the current question, and does not take over navigation', () => {
    expect(matchCommand('Mark this question.')).toMatchObject({ ok: true, intent: { type: 'choose_question' } });
    expect(matchCommand('यह प्रश्न चुनो।')).toMatchObject({ ok: true, intent: { type: 'choose_question' } });
    expect(matchCommand('मार्क दिस क्वेश्चन')).toMatchObject({ ok: true, intent: { type: 'choose_question' } });
    expect(matchCommand('Go to question 3.')).toMatchObject({ ok: true, intent: { type: 'goto_question', n: 3 } });
    expect(matchCommand('Mark.').ok).toBe(false);
  });
});

describe('internal choice in the engine', () => {
  it('reads a choice, and warns on the second alternative when the first is answered', async () => {
    const e = make();
    expect(e.describeQuestion(1)).toBe('Question 2 of 4. On the paper, question 2, part a. Answer either this or question 3. It carries 3 marks. Explain why ice floats.');
    await e.runCommandText('go to question 2');
    await e.dictateText('Ice is less dense than water.');
    await e.runCommandText('next question');
    expect(said(e)).toBe(
      'Question 3 of 4. On the paper, question 2, part b. Answer either this or question 2. You have already answered question 2, the other choice. Only one of them will be marked. It carries 3 marks. Explain why metals conduct heat.',
    );
  });

  it('chooses by voice or button, keeps the other answer, and records the choice', async () => {
    const e = make();
    await e.runCommandText('go to question 2');
    await e.dictateText('Ice is less dense than water.');
    await e.runCommandText('go to question 3');
    await e.dictateText('Metals have free electrons.');
    await e.runCommandText('mark question 3');
    expect(said(e)).toBe('Question 3 will be marked, not question 2. Your answer to question 2 is kept, but will not be marked. To change this, say mark question 2.');
    expect(e.session.choices).toEqual({ [QA.choiceGroup!]: QB.id });
    expect(e.session.answers[QA.id].sentences).toHaveLength(1); // nothing deleted
    await e.runCommandText('mark this question');
    expect(said(e)).toBe('Question 3 is already chosen to be marked.');
    await e.chooseAlternative(1, 'button');
    expect(said(e)).toMatch(/^Question 2 will be marked, not question 3\./);
    const r = verifyAudit(PAPER, e.session);
    expect(r.ok).toBe(true);
    expect(e.session.audit!.filter((x) => x.kind === 'choice')).toHaveLength(2);
    expect(r.changes).toBe(2); // choices are not counted as answer changes
  });

  it('refuses to choose a question that is not a choice', async () => {
    const e = make();
    await e.runCommandText('mark question 1');
    expect(said(e)).toBe('Question 1 is not a choice between questions, so there is nothing to choose. Nothing was changed.');
    expect(e.session.choices).toBeUndefined();
  });

  it('counts a choice once when submitting, and asks for a choice when both are answered', async () => {
    const e = make();
    await e.runCommandText('go to question 2');
    await e.dictateText('Ice floats.');
    await e.runCommandText('submit');
    expect(said(e)).toBe('You answered 1 of 3 questions, 2 words in total. Say confirm to submit, or cancel to keep writing.');
    await e.runCommandText('cancel');
    await e.runCommandText('which questions are unanswered');
    expect(said(e)).toBe('Unanswered: questions 1, 4.');
    await e.runCommandText('go to question 3');
    await e.dictateText('Metals conduct.');
    await e.runCommandText('submit');
    expect(said(e)).toBe(
      'You answered 1 of 3 questions, 4 words in total. You answered both question 2 and question 3, and only one will be marked. To choose, hold C and say mark question 2 or mark question 3. If you do not choose, the examiner decides. Say confirm to submit, or cancel to keep writing.',
    );
    await e.runCommandText('confirm'); // not blocked: the examiner decides, nothing is lost
    expect(e.session.submitted).toBe(true);
  });
});

describe('answer record', () => {
  it('shows a choice changed outside the app', () => {
    const s = fresh();
    s.choices = { [QA.choiceGroup!]: QA.id };
    recordChoice(s, QA.choiceGroup!, QA.id, 1);
    expect(verifyAudit(PAPER, s).ok).toBe(true);
    s.choices = { [QA.choiceGroup!]: QB.id }; // edited in the file, not recorded
    expect(verifyAudit(PAPER, s).problems).toEqual(['The choice between question 2(a) (said as question 2) and question 2(b) (said as question 3) does not match its last recorded version.']);
    delete s.choices;
    expect(verifyAudit(PAPER, s).problems).toEqual(['The choice between question 2(a) (said as question 2) and question 2(b) (said as question 3) does not match its last recorded version.']);
  });

  it('keeps the earlier submit digest when no choice was made, and covers choices when one was', () => {
    const a = fresh();
    const b = fresh();
    b.choices = { [QA.choiceGroup!]: QA.id };
    recordChoice(b, QA.choiceGroup!, QA.id, 1);
    expect(recordSubmit(a, PAPER, 2).digest).not.toBe(recordSubmit(b, PAPER, 2).digest);
  });
});
