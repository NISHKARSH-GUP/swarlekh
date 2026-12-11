import { describe, it, expect } from 'vitest';
import { roomSummary, roomCounts, describeEvent, byNewest, IDLE_AFTER_MS } from '../../shared/room';
import type { Paper, SessionState } from '../../shared/types';

const paper: Paper = {
  id: 'p', title: 'Physics', language: 'en-IN', durationMin: 60, extraTimeMin: 20,
  questions: [
    { id: 'q1', number: 1, text: 'One', marks: 2 },
    { id: 'q2', number: 2, text: 'Two', marks: 3 },
    { id: 'q3', number: 3, text: 'Three', marks: 5 },
  ],
};
const MIN = 60000;
const T0 = 1_000_000;

function session(over: Partial<SessionState> = {}): SessionState {
  return {
    id: 's1', paperId: 'p', createdAt: T0, updatedAt: T0, currentQuestion: 1, submitted: false, pieces: {},
    startedAt: T0,
    answers: { q1: { questionId: 'q1', sentences: [{ id: 'a', parts: [{ pieceId: 'x', text: 'one two three' }] }] } },
    log: [{ t: T0, type: 'listen-start' }],
    ...over,
  };
}

describe('roomSummary', () => {
  it('reports progress and counts without the answers', () => {
    const r = roomSummary(paper, session({
      log: [{ t: T0, type: 'command-unmatched', detail: 'red sentense' }, { t: T0 + 1000, type: 'command-unmatched', detail: 'x' }],
    }), T0 + 5000);
    expect(r).toMatchObject({
      id: 's1', paperTitle: 'Physics', currentQuestion: 2, questions: 3, answered: 1, words: 3,
      submitted: false, startedAt: T0, unmatchedCommands: 2, status: 'writing', lastActivityMs: 4000,
    });
    expect(JSON.stringify(r)).not.toContain('one two three');
  });

  it('counts extra time in the time left', () => {
    expect(roomSummary(paper, session(), T0 + 10 * MIN).timeLeftMs).toBe(70 * MIN); // 60 + 20 - 10
    expect(roomSummary(paper, session(), T0 + 65 * MIN).status).not.toBe('time-up'); // inside extra time
  });

  it('has no time left before the timer starts', () => {
    const r = roomSummary(paper, session({ startedAt: undefined, log: [] }), T0 + 1000);
    expect(r.timeLeftMs).toBeNull();
    expect(r.startedAt).toBeNull();
    expect(r.lastEvent).toBeNull();
    expect(r.status).toBe('writing');
  });

  it('is idle only after more than two minutes without candidate activity', () => {
    expect(roomSummary(paper, session(), T0 + IDLE_AFTER_MS).status).toBe('writing');
    expect(roomSummary(paper, session(), T0 + IDLE_AFTER_MS + 1).status).toBe('idle');
  });

  it('does not count the tool speaking as candidate activity', () => {
    const s = session({ log: [{ t: T0, type: 'nav', detail: '3' }, { t: T0 + 3 * MIN, type: 'speak-start' }, { t: T0 + 3 * MIN + 500, type: 'speak-end' }] });
    const r = roomSummary(paper, s, T0 + 3 * MIN + 1000);
    expect(r.status).toBe('idle');
    expect(r.lastEvent?.text).toBe('Moved to question 3');
  });

  it('is time-up when the full time including extra time has passed', () => {
    const r = roomSummary(paper, session({ log: [{ t: T0 + 80 * MIN, type: 'piece', detail: '4 words' }] }), T0 + 80 * MIN);
    expect(r.timeLeftMs).toBe(0);
    expect(r.status).toBe('time-up');
  });

  it('is submitted once submitted, even after time is up or a long pause', () => {
    const r = roomSummary(paper, session({ submitted: true, log: [{ t: T0, type: 'submit' }] }), T0 + 200 * MIN);
    expect(r.status).toBe('submitted');
    expect(r.lastEvent?.text).toBe('Submitted');
  });

  it('copes with a paper that no longer exists', () => {
    const r = roomSummary(null, session(), T0);
    expect(r).toMatchObject({ paperTitle: 'p', questions: 0, answered: 0, words: 0, timeLeftMs: null });
  });
});

describe('describeEvent', () => {
  it('words log events plainly', () => {
    expect(describeEvent({ t: 0, type: 'command', detail: 'read_sentence' })).toBe('Command: read sentence');
    expect(describeEvent({ t: 0, type: 'piece', detail: '12 words' })).toBe('Dictated a piece (12 words)');
    expect(describeEvent({ t: 0, type: 'piece' })).toBe('Dictated a piece');
    expect(describeEvent({ t: 0, type: 'nav', detail: '3' })).toBe('Moved to question 3');
    expect(describeEvent({ t: 0, type: 'command-unmatched', detail: 'red sentense' })).toBe('Command not understood: “red sentense”');
    expect(describeEvent({ t: 0, type: 'edit', detail: 'delete sentence 2' })).toBe('Edited: delete sentence 2');
    expect(describeEvent({ t: 0, type: 'listen-start' })).toBe('Started listening');
  });
});

describe('roomCounts and order', () => {
  it('lists only the states that occur', () => {
    expect(roomCounts([{ status: 'writing' }, { status: 'submitted' }, { status: 'writing' }, { status: 'idle' }, { status: 'submitted' }, { status: 'writing' }]))
      .toBe('3 writing · 1 idle · 2 submitted');
    expect(roomCounts([])).toBe('No sessions yet.');
  });
  it('sorts newest first by creation, not by last change', () => {
    const a = session({ id: 'a', createdAt: 1, updatedAt: 99 });
    const b = session({ id: 'b', createdAt: 2, updatedAt: 3 });
    expect([a, b].sort(byNewest).map((s) => s.id)).toEqual(['b', 'a']);
  });
});
