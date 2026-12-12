// Natural phrasings mentors used in the live test with real Sarvam recognition (12 Dec 2026), which the fixed
// grammar used to refuse; the guards that keep them safe; and the spoken "Did you mean …?" for safe commands.
import { describe, it, expect } from 'vitest';
import { matchCommand } from '../../shared/commands';
import { Engine } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { parseQuestions } from '../../shared/paper';
import type { Paper, SessionState } from '../../shared/types';

const intent = (s: string) => {
  const m = matchCommand(s);
  return m.ok ? m.intent : null;
};

describe('natural phrasings are understood', () => {
  it.each([
    ['skip', 'next_question'],
    ['Skip this question.', 'next_question'],
    ['skip this one', 'next_question'],
    ['go to the next one', 'next_question'],
    ['move on to the next question', 'next_question'],
    ['What did I write?', 'read_answer'],
    ['what have I written so far', 'read_answer'],
    ['read my answer back to me', 'read_answer'],
    ['read the question again', 'repeat_question'],
    ['What was the question?', 'repeat_question'],
    ['which question am I on', 'repeat_question'],
    ['Say that again.', 'repeat_question'],
    ['repeat that', 'repeat_question'],
    ['delete the last line', 'delete_last'],
    ['erase that', 'scratch'],
    ['How much time do I have?', 'time_left'],
    ['how many minutes are left', 'time_left'],
    ["What's the time?", 'time_left'],
    ['how long do I have', 'time_left'],
    ['how many words have I written', 'word_count'],
    ['which questions are left', 'unanswered'],
    ['which questions have I not answered', 'unanswered'],
    ['Submit my paper.', 'submit'],
    ["I'm finished.", 'submit'],
    ['hand in', 'submit'],
    ['cancel that', 'cancel'],
    ['never mind', 'cancel'],
    ["no, don't submit", 'cancel'],
    ['not yet', 'cancel'],
    ['speak a bit faster', 'speech_faster'],
    ['a little slower', 'speech_slower'],
    ['new line', 'new_paragraph'],
  ])('%s', (said, type) => expect(intent(said)?.type).toBe(type));

  it('numbers and ordinals land on the right question or sentence', () => {
    expect(intent('go back to question 2')).toEqual({ type: 'goto_question', n: 2 });
    expect(intent('back to question three')).toEqual({ type: 'goto_question', n: 3 });
    expect(intent('read the second sentence')).toEqual({ type: 'read_sentence', n: 2 });
    expect(intent('read the 3rd sentence')).toEqual({ type: 'read_sentence', n: 3 });
    expect(intent('delete the first sentence')).toEqual({ type: 'delete_sentence', n: 1 });
  });

  it('"change X to Y" and "replace the word X with Y" are replaces of the words themselves', () => {
    expect(intent('change cell to tissue')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
    expect(intent('Replace the word cell with tissue.')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
    expect(intent('replace "cell" with "tissue"')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
  });
});

describe('guards', () => {
  it('a count is never read as a sentence number: "delete two sentences" deletes nothing', () => {
    expect(intent('delete two sentences')?.type).not.toBe('delete_sentence');
    expect(intent('read two sentences')?.type).not.toBe('read_sentence');
  });
  it('navigation and blanks with "change" stay what they were', () => {
    expect(intent('change to question 2')).toEqual({ type: 'goto_question', n: 2 });
    expect(intent('change blank 2')).toEqual({ type: 'goto_blank', n: 2 });
    expect(intent('change to next question')?.type).toBe('next_question');
  });
  it('documented commands are unchanged', () => {
    expect(intent('scratch that')?.type).toBe('scratch');
    expect(intent('read sentence 2')).toEqual({ type: 'read_sentence', n: 2 });
    expect(intent('go back')?.type).toBe('prev_question');
    expect(intent('replace cell with tissue')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
    expect(intent('undo that')?.type).toBe('undo');
  });
});

describe('a refused phrase names the closest safe command', () => {
  it.each([
    ['how many minutes do I still have', 'time_left'],
    ['please submit everything now', 'submit'],
    ['I want to see question 4', 'goto_question'],
    ['skip ahead please', 'next_question'],
  ])('%s', (said, type) => {
    const m = matchCommand(said);
    expect(m.ok).toBe(false);
    if (!m.ok) expect(m.suggestion).toBe(type);
  });
});

describe('the spoken refusal', () => {
  const paper: Paper = { id: 'p', title: 'Paper', language: 'en-IN', durationMin: 30, extraTimeMin: 0, questions: parseQuestions('1. Describe a plant cell. (5 marks)\n2. Describe an animal cell. (5 marks)') };
  const fresh = (): SessionState => ({ id: 's', paperId: 'p', createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });
  const make = () => new Engine({ paper, session: fresh(), stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true, waits: { read: 50, edit: 150, landing: 300 } });
  const said = (e: Engine) => e.captions.at(-1)!.text;

  it('says "Did you mean …?" for a safe command, and changes nothing', async () => {
    const e = make();
    await e.runCommandText('How many minutes do I still have?');
    expect(said(e)).toBe('I heard "How many minutes do I still have". I did not change anything. Did you mean time left? Hold C and say it.');
    expect(e.session.currentQuestion).toBe(0);
  });
  it('never suggests a destructive command, and keeps the help line otherwise', async () => {
    const e = make();
    await e.runCommandText('wipe out sentence two');
    expect(said(e)).toMatch(/Say help for the list of commands\.$/);
  });
  it('a mishearing that lands on a swear word is not spoken back', async () => {
    const e = make();
    await e.runCommandText('Wood, cunt.');
    expect(said(e)).not.toMatch(/cunt/i);
    expect(said(e)).toMatch(/^I heard "Wood, …"/);
  });
});
