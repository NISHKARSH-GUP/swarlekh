// Answer record: SHA-256, chain building, tamper detection, and the server's continuation check.
import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  sha256, answerDigest, EMPTY_DIGEST, GENESIS, recordChanges, recordSubmit, verifyAudit, checkContinuation, shortCode,
} from '../../shared/audit';
import type { Answer, SessionState } from '../../shared/types';
import { SAMPLE_PAPER } from '../../shared/sample-paper';

const IDS = ['q1', 'q2', 'q3'];
const ans = (qid: string, ...texts: string[]): Answer => ({
  questionId: qid,
  sentences: texts.map((t, i) => ({ id: `${qid}s${i}`, parts: [{ pieceId: null, text: t }] })),
});
const fresh = (): SessionState => ({
  id: 's', paperId: 'p', createdAt: 0, updatedAt: 0, currentQuestion: 0, answers: {}, pieces: {}, log: [], submitted: false,
});
const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x));

/** A session with three recorded changes on two questions, then a submit. */
function written(): SessionState {
  const s = fresh();
  recordChanges(s, IDS, 'change', 1);
  s.answers.q1 = ans('q1', 'Photosynthesis makes sugar.');
  recordChanges(s, IDS, 'piece', 2);
  s.answers.q2 = ans('q2', 'Water boils at 100 degrees.');
  recordChanges(s, IDS, 'piece', 3);
  s.answers.q1 = ans('q1', 'Photosynthesis makes sugar.', 'It needs light.');
  recordChanges(s, IDS, 'edit', 4);
  s.submitted = true;
  recordSubmit(s, IDS, 5);
  return s;
}

describe('sha256', () => {
  it('matches the standard test vectors', () => {
    expect(sha256('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(sha256('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
    expect(sha256('abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu')).toBe(
      'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
    );
  });
  it('agrees with Node for non-ASCII text and lengths around the block boundary', () => {
    for (const t of ['प्रकाश संश्लेषण', 'emoji 😀 and ü', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), 'b'.repeat(1000)]) {
      expect(sha256(t)).toBe(createHash('sha256').update(t, 'utf8').digest('hex'));
    }
  });
});

describe('answer digest', () => {
  it('gives empty and missing answers one fixed digest', () => {
    expect(answerDigest(undefined)).toBe(EMPTY_DIGEST);
    expect(answerDigest({ questionId: 'q1', sentences: [] })).toBe(EMPTY_DIGEST);
  });
  it('changes with text and with paragraph or point flags, not with sentence ids or pieces', () => {
    const a = ans('q1', 'One.', 'Two.');
    const b = clone(a);
    b.sentences[0].id = 'other';
    b.sentences[0].parts = [{ pieceId: 'p9', text: 'One.' }];
    expect(answerDigest(b)).toBe(answerDigest(a));
    const c = clone(a);
    c.sentences[1].paragraphBreak = true;
    expect(answerDigest(c)).not.toBe(answerDigest(a));
    const d = clone(a);
    d.sentences[1].point = true;
    expect(answerDigest(d)).not.toBe(answerDigest(c));
    expect(answerDigest(ans('q1', 'One.', 'Two!'))).not.toBe(answerDigest(a));
  });
});

describe('building the chain', () => {
  it('adds one linked entry per changed answer, nothing when nothing changed', () => {
    const s = written();
    const chain = s.audit!;
    expect(chain.map((e) => [e.seq, e.kind, e.qid])).toEqual([
      [1, 'piece', 'q1'], [2, 'piece', 'q2'], [3, 'edit', 'q1'], [4, 'submit', '*'],
    ]);
    expect(chain[0].prev).toBe(GENESIS);
    chain.slice(1).forEach((e, i) => expect(e.prev).toBe(chain[i].hash));
    expect(recordChanges(s, IDS, 'change', 6)).toEqual([]);
  });
  it('records a change in two questions at once as two entries', () => {
    const s = fresh();
    s.answers.q1 = ans('q1', 'A.');
    s.answers.q3 = ans('q3', 'C.');
    expect(recordChanges(s, IDS, 'edit', 1).map((e) => e.qid)).toEqual(['q1', 'q3']);
  });
  it('records clearing an answer back to empty', () => {
    const s = written();
    s.answers.q2 = ans('q2');
    const [e] = recordChanges(s, IDS, 'edit', 9);
    expect(e.digest).toBe(EMPTY_DIGEST);
    expect(verifyAudit(IDS, s).ok).toBe(true);
  });
  it('verifies as intact with a readable code', () => {
    const s = written();
    const r = verifyAudit(IDS, s);
    expect(r).toMatchObject({ ok: true, recorded: true, entries: 4, changes: 3, problems: [], changesAfterSubmit: 0 });
    expect(r.head).toBe(s.audit![3].hash);
    expect(r.code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);
    expect(r.code).toBe(shortCode(r.head));
  });
  it('accepts a paper and names questions by number', () => {
    const s = { ...fresh(), audit: [] };
    const q = SAMPLE_PAPER.questions[1];
    s.answers[q.id] = ans(q.id, 'Typed later.');
    const r = verifyAudit(SAMPLE_PAPER, s);
    expect(r.problems).toEqual([`The answer to question ${q.number} does not match its last recorded version.`]);
    recordChanges(s, SAMPLE_PAPER, 'edit', 1);
    expect(verifyAudit(SAMPLE_PAPER, s).ok).toBe(true);
  });
});

describe('tamper detection', () => {
  it('catches answer text edited without a new entry', () => {
    const s = written();
    s.answers.q2.sentences[0].parts[0].text = 'Water boils at 90 degrees.';
    const r = verifyAudit(IDS, s);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual(['The answer to question 2 does not match its last recorded version.']);
  });
  it('catches a deleted entry', () => {
    const s = written();
    s.audit!.splice(1, 1);
    const r = verifyAudit(IDS, s);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.startsWith('Entry 2: the link to the entry before it is broken'))).toBe(true);
  });
  it('catches the submit entry being removed', () => {
    const s = written();
    s.audit!.pop();
    expect(verifyAudit(IDS, s).problems).toEqual(['The session is marked submitted but the record has no submit entry.']);
  });
  it('catches an edited entry', () => {
    const s = written();
    s.audit![1].digest = answerDigest(ans('q2', 'Something else.'));
    const r = verifyAudit(IDS, s);
    expect(r.ok).toBe(false);
    expect(r.problems).toContain('Entry 2: its contents do not match its hash (the entry was edited).');
  });
  it('catches an edited entry whose hash was recomputed, at the next link', () => {
    const s = written();
    const e = s.audit![1];
    e.t = 99;
    e.hash = sha256(e.prev + JSON.stringify([e.seq, e.t, e.kind, e.qid, e.digest]));
    expect(verifyAudit(IDS, s).problems).toContain('Entry 3: the link to the entry before it is broken (an entry was removed, added or reordered).');
  });
  it('lists breaks the server recorded', () => {
    const s = written();
    s.integrity = { breaks: [{ at: Date.UTC(2026, 10, 30, 9, 0), storedLength: 4, receivedLength: 2 }] };
    const r = verifyAudit(IDS, s);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      'The server was sent a record that did not continue the one it held (at 2026-11-30T09:00:00.000Z: it held 4 entries, it was sent 2).',
    ]);
  });
  it('reports a session from before the record without failing', () => {
    const s = fresh();
    s.answers.q1 = ans('q1', 'Old.');
    expect(verifyAudit(IDS, s)).toMatchObject({ ok: false, recorded: false, entries: 0, code: '', problems: ['No record: this session predates the answer record.'] });
  });
  it('counts changes made after submission without calling them a problem', () => {
    const s = written();
    s.answers.q3 = ans('q3', 'Late.');
    recordChanges(s, IDS, 'edit', 7);
    expect(verifyAudit(IDS, s)).toMatchObject({ ok: true, changesAfterSubmit: 1 });
  });
});

describe('server continuation check', () => {
  it('accepts a chain that extends the stored one and takes no integrity from the client', () => {
    const stored = written();
    const incoming = clone(stored);
    incoming.answers.q3 = ans('q3', 'More.');
    recordChanges(incoming, IDS, 'edit', 8);
    incoming.integrity = { breaks: [] };
    const saved = checkContinuation(stored, incoming, 100);
    expect(saved.integrity).toBeUndefined();
    expect(saved.audit).toHaveLength(5);
  });
  it('accepts anything when nothing is stored, or the stored copy has no record', () => {
    const incoming = written();
    incoming.integrity = { breaks: [{ at: 1, storedLength: 1, receivedLength: 0 }] };
    expect(checkContinuation(null, incoming, 100).integrity).toBeUndefined();
    expect(checkContinuation(fresh(), incoming, 100).integrity).toBeUndefined();
  });
  it('keeps the data but notes a break when the chain is rewritten', () => {
    const stored = written();
    const forged = fresh();
    forged.answers.q1 = ans('q1', 'A better answer.');
    recordChanges(forged, IDS, 'edit', 2);
    recordSubmit(forged, IDS, 3);
    const saved = checkContinuation(stored, forged, 100);
    expect(saved.answers.q1.sentences[0].parts[0].text).toBe('A better answer.');
    expect(saved.integrity).toEqual({ breaks: [{ at: 100, storedLength: 4, receivedLength: 2 }] });
    expect(verifyAudit(IDS, saved).ok).toBe(false); // the rewritten chain is self-consistent; the break is what shows
  });
  it('notes a break for a shortened chain, an edited stored entry, or a missing record', () => {
    const stored = written();
    const short = clone(stored);
    short.audit!.pop();
    expect(checkContinuation(stored, short, 1).integrity!.breaks).toHaveLength(1);
    const edited = clone(stored);
    edited.audit![0].hash = 'x';
    expect(checkContinuation(stored, edited, 1).integrity!.breaks).toHaveLength(1);
    const none = clone(stored);
    delete none.audit;
    expect(checkContinuation(stored, none, 1).integrity!.breaks[0]).toEqual({ at: 1, storedLength: 4, receivedLength: 0 });
  });
  it('carries earlier breaks over and the client cannot clear them', () => {
    const stored = written();
    stored.integrity = { breaks: [{ at: 5, storedLength: 2, receivedLength: 1 }] };
    const next = clone(stored);
    delete next.integrity;
    expect(checkContinuation(stored, next, 9).integrity).toEqual(stored.integrity);
  });
});
