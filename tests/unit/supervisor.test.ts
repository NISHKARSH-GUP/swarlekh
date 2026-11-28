import { describe, it, expect } from 'vitest';
import { parseQuestions } from '../../shared/paper';
import { summarise, summaryCsv } from '../../shared/summary';
import { SAMPLE_PAPER } from '../../shared/sample-paper';
import type { SessionState } from '../../shared/types';

describe('parseQuestions', () => {
  it('reads marks and word limits in several formats', () => {
    const q = parseQuestions('1. Describe photosynthesis. (5 marks, 120 words)\nWhat is a cell? | 2 | 40\n\nQ3) Define force [3]\nName two gases.');
    expect(q.map((x) => [x.text, x.marks, x.wordLimit])).toEqual([
      ['Describe photosynthesis.', 5, 120],
      ['What is a cell?', 2, 40],
      ['Define force', 3, undefined],
      ['Name two gases.', 1, undefined],
    ]);
    expect(q.map((x) => x.number)).toEqual([1, 2, 3, 4]);
  });
});

describe('summarise', () => {
  it('splits dictating from reviewing and counts corrections', () => {
    const s: SessionState = {
      id: 's', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, submitted: true, pieces: {},
      startedAt: 0,
      answers: { q1: { questionId: 'q1', sentences: [{ id: 'a', parts: [{ pieceId: 'p', text: 'one two three four five six' }] }] } },
      log: [
        { t: 0, type: 'listen-start' }, { t: 0, type: 'piece' }, { t: 60000, type: 'listen-stop' },
        { t: 70000, type: 'command', detail: 'scratch' }, { t: 80000, type: 'command', detail: 'read_answer' },
        { t: 120000, type: 'submit' },
      ],
      review: { uncorrectedErrors: 1 },
    };
    const m = summarise(SAMPLE_PAPER, s);
    expect(m.totalMs).toBe(120000);
    expect(m.dictatingMs).toBe(60000);
    expect(m.editingShare).toBe(0.5);
    expect(m.words).toBe(6);
    expect(m.wordsPerMinute).toBe(3);
    expect(m.corrections).toBe(1);
    expect(summaryCsv(SAMPLE_PAPER, s)).toContain('uncorrected_errors,1');
  });
  it('does not report a words-per-minute figure for a session under a minute', () => {
    const s: SessionState = {
      id: 'q', paperId: SAMPLE_PAPER.id, createdAt: 0, updatedAt: 0, currentQuestion: 0, submitted: true, pieces: {}, startedAt: 0,
      answers: { q1: { questionId: 'q1', sentences: [{ id: 'a', parts: [{ pieceId: null, text: 'twenty four words '.repeat(8) }] }] } },
      log: [{ t: 500, type: 'submit' }],
    };
    expect(summarise(SAMPLE_PAPER, s).wordsPerMinute).toBeNull();
  });
});
