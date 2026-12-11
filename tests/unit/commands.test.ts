import { describe, it, expect } from 'vitest';
import { matchCommand } from '../../shared/commands';

const ok = (s: string) => {
  const r = matchCommand(s);
  if (!r.ok) throw new Error(`no match for "${s}": ${r.reason}`);
  return r.intent;
};

describe('command matcher', () => {
  it('matches basic commands with punctuation and case from the recogniser', () => {
    expect(ok('Scratch that.')).toEqual({ type: 'scratch' });
    expect(ok('Read my answer.')).toEqual({ type: 'read_answer' });
    expect(ok('Next question')).toEqual({ type: 'next_question' });
    expect(ok('Undo.')).toEqual({ type: 'undo' });
  });
  it('reads numbers as digits, words, ordinals and homophones', () => {
    expect(ok('Read sentence 3.')).toEqual({ type: 'read_sentence', n: 3 });
    expect(ok('read sentence three')).toEqual({ type: 'read_sentence', n: 3 });
    expect(ok('read sentence to')).toEqual({ type: 'read_sentence', n: 2 });
    expect(ok('Read sentence for.')).toEqual({ type: 'read_sentence', n: 4 });
    expect(ok('delete sentence twenty one')).toEqual({ type: 'delete_sentence', n: 21 });
    expect(ok('go to question second')).toEqual({ type: 'goto_question', n: 2 });
    expect(ok('read sentence number 12')).toEqual({ type: 'read_sentence', n: 12 });
  });
  it('tolerates sound-alikes and fillers', () => {
    expect(ok('please read sentense 2')).toEqual({ type: 'read_sentence', n: 2 });
    expect(ok('Okay, scratch that please.')).toEqual({ type: 'scratch' });
    expect(ok('red the last sentence')).toEqual({ type: 'read_last' });
  });
  it('real-voice mishearings from the golden set', () => {
    expect(ok('Spelled photosynthesis.')).toEqual({ type: 'spell', word: 'photosynthesis' });
    expect(ok('Put it back.')).toEqual({ type: 'redo' });
    expect(ok('Rido.')).toEqual({ type: 'redo' }); // Sarvam's spelling with no key terms
  });
  it('navigation with everyday verbs (owner testing, 28 Nov)', () => {
    expect(ok('Change to question 1.')).toEqual({ type: 'goto_question', n: 1 });
    expect(ok('change to question two')).toEqual({ type: 'goto_question', n: 2 });
    expect(ok('Switch to question 3.')).toEqual({ type: 'goto_question', n: 3 });
    expect(ok('move to question to')).toEqual({ type: 'goto_question', n: 2 });
    expect(ok('Take me to question 2.')).toEqual({ type: 'goto_question', n: 2 });
    expect(ok('Jump to question number 3.')).toEqual({ type: 'goto_question', n: 3 });
    expect(ok('Go to the next question.')).toEqual({ type: 'next_question' });
    expect(ok('Change to the next question.')).toEqual({ type: 'next_question' });
    expect(ok('Switch to previous question.')).toEqual({ type: 'prev_question' });
    expect(ok('Next one.')).toEqual({ type: 'next_question' });
    // "change" still means replace when there is a "with"
    expect(ok('Change cell with tissue.')).toEqual({ type: 'replace', from: 'cell', to: 'tissue' });
  });
  it('parses replace with verbatim words', () => {
    expect(ok('Replace mitochondria with nucleus.')).toEqual({ type: 'replace', from: 'mitochondria', to: 'nucleus' });
    expect(ok('replace "their" with "there"')).toEqual({ type: 'replace', from: 'their', to: 'there' });
  });
  it('refuses replace X with X', () => {
    expect(matchCommand('Replace chlorophyll with chlorophyll.').ok).toBe(false);
  });
  it('spell strips "the word"', () => {
    expect(ok('spell the word photosynthesis')).toEqual({ type: 'spell', word: 'photosynthesis' });
  });
  it('accepts a repeated command, rejects mixed ones', () => {
    expect(ok('Read sentence 2. Read sentence 2.')).toEqual({ type: 'read_sentence', n: 2 });
    expect(ok('Um. Scratch that.')).toEqual({ type: 'scratch' });
    expect(matchCommand('Read sentence 2. Delete sentence 3.').ok).toBe(false);
    expect(matchCommand('Delete sentence 2. The cell is alive.').ok).toBe(false);
  });
  it('refuses unclear input rather than guessing', () => {
    expect(matchCommand('the cell is the basic unit of life').ok).toBe(false);
    expect(matchCommand('delete').ok).toBe(false);
    expect(matchCommand('').ok).toBe(false);
  });
});

describe('reading speed commands', () => {
  it('English and Hindi', () => {
    expect(ok('Faster.')).toEqual({ type: 'speech_faster' });
    expect(ok('speak faster please')).toEqual({ type: 'speech_faster' });
    expect(ok('Slow down.')).toEqual({ type: 'speech_slower' });
    expect(ok('read slower')).toEqual({ type: 'speech_slower' });
    expect(ok('Normal speed.')).toEqual({ type: 'speech_normal' });
    expect(ok('तेज़ बोलो।')).toEqual({ type: 'speech_faster' });
    expect(ok('धीरे बोलो।')).toEqual({ type: 'speech_slower' });
    expect(ok('सामान्य गति।')).toEqual({ type: 'speech_normal' });
  });
  it('"after" alone is not "faster"', () => {
    expect(matchCommand('after').ok).toBe(false);
  });
});
