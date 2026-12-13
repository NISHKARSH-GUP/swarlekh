// Natural phrasings mentors used in the live test with real Sarvam recognition (12 Dec 2026), which the fixed
// grammar used to refuse; the guards that keep them safe; and the spoken "Did you mean …?" for safe commands.
import { describe, it, expect } from 'vitest';
import { matchCommand } from '../../shared/commands';
import { Engine } from '../../web/src/engine/engine';
import { MockStt } from '../../web/src/speech/stt';
import { SilentTts } from '../../web/src/speech/tts';
import { ServerSync } from '../../web/src/engine/persist';
import { parseQuestions } from '../../shared/paper';
import { appendToSentence, sentenceText } from '../../shared/document';
import type { Answer, Paper, SessionState } from '../../shared/types';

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
    ['I would like question 4 now', 'goto_question'],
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

// Second judging pass (12 Dec 2026): phrasings the judges' off-script session refused, and edits that must not happen.
describe('second pass: ordinals, erase, confirm, Hindi', () => {
  it.each([
    ['go to the second question', { type: 'goto_question', n: 2 }],
    ['the third question', { type: 'goto_question', n: 3 }],
    ['switch to the 4th question', { type: 'goto_question', n: 4 }],
    ['read question 3', { type: 'goto_question', n: 3 }],
    ['I want to go to question 4', { type: 'goto_question', n: 4 }],
    ['erase sentence 2', { type: 'delete_sentence', n: 2 }],
    ['erase the first sentence', { type: 'delete_sentence', n: 1 }],
    ['scratch sentence 3', { type: 'delete_sentence', n: 3 }],
    ['yes submit', { type: 'confirm' }],
    ['Confirm submit.', { type: 'confirm' }],
    ['समय कितना है', { type: 'time_left' }],
    ['पूर्ववत करो।', { type: 'undo' }],
  ])('%s', (said, want) => expect(intent(said)).toEqual(want));

  it('"read question" with no number still reads the current question', () => {
    expect(intent('read question')?.type).toBe('repeat_question');
  });

  it('"last question" is refused (previous or final?) and asks for the number', () => {
    for (const s of ['last question', 'go to the last question']) {
      const m = matchCommand(s);
      expect(m.ok).toBe(false);
      if (!m.ok) expect(m.suggestion).toBe('goto_question');
    }
  });

  it('erasing by count still deletes nothing', () => {
    expect(matchCommand('erase two sentences').ok).toBe(false);
  });
});

describe('second pass: a replace must name words in the answer', () => {
  it.each(['change it to b', 'replace it with b', 'change that to true', 'replace this with that', 'change it to option b', 'change everything to false', 'इसे बदलो'])(
    '%s is refused',
    (s) => expect(matchCommand(s).ok).toBe(false),
  );
  it('"change X to" an option letter or true/false is an answer, not an edit', () => {
    expect(matchCommand('change cell to b').ok).toBe(false);
    expect(matchCommand('change oxygen to option c').ok).toBe(false);
  });
  it('the word itself can still be replaced when it is named as a word', () => {
    expect(intent('replace the word it with this')).toEqual({ type: 'replace', from: 'it', to: 'this' });
    expect(intent('replace "that" with which')).toEqual({ type: 'replace', from: 'that', to: 'which' });
    expect(intent('replace cell with b')).toEqual({ type: 'replace', from: 'cell', to: 'b' });
    expect(intent('change cell to tissue')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
  });
});

// "Append carbon dioxide at the end of line 1" (owner's live try, 12 Dec 2026): words added to an existing sentence.
describe('append words to the end of a sentence', () => {
  it.each([
    ['Append carbon dioxide at the end of line 1.', { type: 'append', sentence: 1, text: 'carbon dioxide' }],
    ['add carbon dioxide at the end of line 1', { type: 'append', sentence: 1, text: 'carbon dioxide' }],
    ['add water to sentence 2', { type: 'append', sentence: 2, text: 'water' }],
    ['add oxygen and water at the end of sentence number 2', { type: 'append', sentence: 2, text: 'oxygen and water' }],
    ['add water at the end of the second sentence', { type: 'append', sentence: 2, text: 'water' }],
    ['append, and water to the last line', { type: 'append', sentence: 0, text: 'and water' }],
    ['add water to the end of my answer', { type: 'append', sentence: 0, text: 'water' }],
    ['वाक्य 1 के अंत में पानी जोड़ो', { type: 'append', sentence: 1, text: 'पानी' }],
  ])('%s', (said, want) => expect(intent(said)).toEqual(want));

  it('other commands that start with "add" stay what they were, and vague ones are refused', () => {
    expect(intent('add after sentence 2')).toEqual({ type: 'add_after', n: 2 });
    expect(matchCommand('add it to line 1').ok).toBe(false);
    expect(matchCommand('add water to the line').ok).toBe(false);
  });

  const a: Answer = { questionId: 'q1', sentences: [
    { id: 's1', parts: [{ pieceId: 'p1', text: 'Plants make food using chlorophyll,' }, { pieceId: 'p2', text: 'sunlight.' }] },
    { id: 's2', parts: [{ pieceId: 'p3', text: 'Plants need water' }] },
  ] };
  it('goes before the full stop, as said, as a new part with no recording behind it', () => {
    const r = appendToSentence(a, 1, 'carbon dioxide');
    expect(sentenceText(r.answer.sentences[0])).toBe('Plants make food using chlorophyll, sunlight carbon dioxide.');
    expect(r.answer.sentences[0].parts.at(-1)).toEqual({ pieceId: null, text: 'carbon dioxide.' });
    expect(r.say).toBe('Added to sentence 1. It now reads: Plants make food using chlorophyll, sunlight carbon dioxide.');
  });
  it('a spoken comma becomes a comma; a sentence with no full stop gets none', () => {
    expect(sentenceText(appendToSentence(a, 1, 'comma carbon dioxide').answer.sentences[0])).toBe('Plants make food using chlorophyll, sunlight, carbon dioxide.');
    expect(sentenceText(appendToSentence(a, 2, 'and light.').answer.sentences[1])).toBe('Plants need water and light');
  });
  it('a sentence that does not exist changes nothing', () => {
    expect(appendToSentence(a, 3, 'x')).toMatchObject({ changed: false, say: 'There is no sentence 3. The answer has 2 sentences.' });
  });

  const paper: Paper = { id: 'p', title: 'Paper', language: 'en-IN', durationMin: 30, extraTimeMin: 0, questions: parseQuestions('1. Describe photosynthesis. (5 marks)\n2. Describe respiration. (5 marks)') };
  const fresh = (): SessionState => ({ id: 's', paperId: 'p', createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });
  it('in the engine: added, read back, and undone by "undo"', async () => {
    const e = new Engine({ paper, session: fresh(), stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true, waits: { read: 50, edit: 150, landing: 300 } });
    await e.dictateText('Plants make food using sunlight. Oxygen is released.');
    await e.runCommandText('Append carbon dioxide at the end of line 1.');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants make food using sunlight carbon dioxide.', 'Oxygen is released.']);
    expect(e.captions.at(-1)!.text).toMatch(/It now reads: Plants make food using sunlight carbon dioxide\./);
    await e.runCommandText('undo');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants make food using sunlight.', 'Oxygen is released.']);
  });
});

// "replace water with juice in sentence 1" wrote "juice in sentence 1" into the answer (third judging pass, 13 Dec 2026).
describe('replace with the sentence named', () => {
  it.each([
    ['Replace water with juice in sentence 1.', { type: 'replace', from: 'water', to: 'juice', sentence: 1 }],
    ['replace water with juice in line two', { type: 'replace', from: 'water', to: 'juice', sentence: 2 }],
    ['replace water with juice in the second sentence', { type: 'replace', from: 'water', to: 'juice', sentence: 2 }],
    ['replace water with juice of the third line', { type: 'replace', from: 'water', to: 'juice', sentence: 3 }],
    ['replace water with juice in the last sentence', { type: 'replace', from: 'water', to: 'juice', sentence: 0 }],
    ['replace water in sentence 2 with juice', { type: 'replace', from: 'water', to: 'juice', sentence: 2 }],
    ['change water to juice in sentence 1', { type: 'replace', from: 'water', to: 'juice', sentence: 1 }],
    ['replace line with curve in line 3', { type: 'replace', from: 'line', to: 'curve', sentence: 3 }],
  ])('%s', (said, want) => expect(intent(said)).toEqual(want));

  it('without a sentence number the words are kept as said', () => {
    expect(intent('replace pen with pen holder in line')).toEqual({ type: 'replace', from: 'pen', to: 'pen holder in line' });
    expect(intent('replace water with juice in sentence')).toEqual({ type: 'replace', from: 'water', to: 'juice in sentence' });
    expect(intent('replace cell with tissue')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
  });

  const paper: Paper = { id: 'p', title: 'Paper', language: 'en-IN', durationMin: 30, extraTimeMin: 0, questions: parseQuestions('1. Describe photosynthesis. (5 marks)\n2. Describe respiration. (5 marks)') };
  const fresh = (): SessionState => ({ id: 's', paperId: 'p', createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false });
  const make = () => new Engine({ paper, session: fresh(), stt: new MockStt(), tts: new SilentTts(0), capture: null, sync: new ServerSync(false), ephemeral: true, waits: { read: 50, edit: 150, landing: 300 } });

  it('in the engine: only the named sentence changes, and it is read back', async () => {
    const e = make();
    await e.dictateText('Plants need water. Roots absorb water.');
    await e.runCommandText('Replace water with juice in sentence 2.');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants need water.', 'Roots absorb juice.']);
    expect(e.captions.at(-1)!.text).toBe('Replaced "water" with "juice" in sentence 2. It now reads: Roots absorb juice.');
    await e.runCommandText('undo');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants need water.', 'Roots absorb water.']);
  });
  it('in the engine: "the last sentence", and a sentence without the word changes nothing', async () => {
    const e = make();
    await e.dictateText('Plants need water. Roots absorb water.');
    await e.runCommandText('replace water with juice in the last sentence');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants need water.', 'Roots absorb juice.']);
    await e.runCommandText('replace water with juice in sentence 2');
    expect(e.captions.at(-1)!.text).toBe('Sentence 2 does not contain "water". Nothing changed.');
    expect(e.answer.sentences.map(sentenceText)).toEqual(['Plants need water.', 'Roots absorb juice.']);
    await e.runCommandText('replace water with juice in sentence 9');
    expect(e.captions.at(-1)!.text).toBe('There is no sentence 9. The answer has 2 sentences. Nothing changed.');
  });
});

describe('"read the options" re-reads the question with its options', () => {
  it.each(['read the options', 'What are the options?', 'repeat the options', 'read the choices', 'विकल्प पढ़ो'])('%s', (said) =>
    expect(intent(said)?.type).toBe('repeat_question'),
  );
});
