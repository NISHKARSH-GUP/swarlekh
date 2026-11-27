import { describe, it, expect } from 'vitest';
import { appendPiece, removePiece, deleteSentence, replaceText, answerText, History } from '../../shared/document';
import type { Answer } from '../../shared/types';

const empty: Answer = { questionId: 'q1', sentences: [] };

describe('document', () => {
  it('continues an unterminated sentence across a pause', () => {
    let a = appendPiece(empty, 'p1', 'The cell is').answer;
    a = appendPiece(a, 'p2', 'the basic unit of life. It divides.').answer;
    expect(a.sentences.length).toBe(2);
    expect(answerText(a)).toBe('The cell is the basic unit of life. It divides.');
  });
  it('scratch removes exactly one piece', () => {
    let a = appendPiece(empty, 'p1', 'One. Two.').answer;
    a = appendPiece(a, 'p2', 'Three.').answer;
    const r = removePiece(a, 'p2');
    expect(answerText(r.answer)).toBe('One. Two.');
    expect(r.removedText).toBe('Three.');
  });
  it('deletes and renumbers', () => {
    const a = appendPiece(empty, 'p1', 'One. Two. Three.').answer;
    const r = deleteSentence(a, 2);
    expect(answerText(r.answer)).toBe('One. Three.');
    expect(r.say).toMatch(/^Deleted sentence 2/);
    expect(deleteSentence(a, 9).changed).toBe(false);
  });
  it('replace asks when ambiguous and keeps case', () => {
    const a = appendPiece(empty, 'p1', 'The cell wall. A cell membrane.').answer;
    const amb = replaceText(a, 'cell', 'cel');
    expect(amb.changed).toBe(false);
    expect(amb.needsChoice?.count).toBe(2);
    const r = replaceText(a, 'cell', 'plant cell', 2);
    expect(answerText(r.answer)).toBe('The cell wall. A plant cell membrane.');
    const b = appendPiece(empty, 'p1', 'Mitochondria is the powerhouse.').answer;
    expect(answerText(replaceText(b, 'mitochondria', 'the nucleus').answer)).toBe('The nucleus is the powerhouse.');
  });
  it('history undo/redo', () => {
    const h = new History<number>(50);
    h.push('a', 0, 1); h.push('b', 1, 2);
    expect(h.undo()?.before).toBe(1);
    expect(h.redo()?.after).toBe(2);
  });
});
