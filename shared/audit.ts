// Tamper-evident answer record: a hash chain over every change to every answer (DECISIONS #40).
// Pure and synchronous, so the browser, the server and the tests compute exactly the same hashes.
// Tamper-evident, not tamper-proof: anyone holding the session file and this code can build a new,
// consistent chain. What makes a later edit visible is the server refusing to accept a chain that does
// not continue the one it already holds (checkContinuation) and the verification code printed at submit.
import type { Answer, AuditEntry, Paper, SessionState } from './types';
import { sentenceText } from './document';
import { sheetName } from './paper';

// ---------- SHA-256 (FIPS 180-4) ----------
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function utf8(s: string): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        c = 0x10000 + ((c - 0xd800) << 10) + (d - 0xdc00);
        i++;
      }
    } else if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // lone surrogate, as TextEncoder does
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

/** SHA-256 of the UTF-8 bytes of a string, as 64 lowercase hex digits. */
export function sha256(text: string): string {
  const msg = utf8(text);
  const bitLen = msg.length * 8;
  const total = Math.ceil((msg.length + 9) / 64) * 64;
  const buf = new Uint8Array(total);
  buf.set(msg);
  buf[msg.length] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(bitLen / 0x100000000));
  dv.setUint32(total - 4, bitLen >>> 0);
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
}

// ---------- digests and entries ----------
export const GENESIS = 'swarlekh-answer-record-v1';

/**
 * Canonical form: each sentence's text with its paragraph and point flags, in order; then, only when present,
 * the objective answer (choice, and the words in each blank), so written answers keep their earlier digests.
 */
const canonicalAnswer = (a: Answer | undefined): string => {
  const sentences = (a?.sentences ?? []).map((s) => [sentenceText(s), s.paragraphBreak ? 1 : 0, s.point ? 1 : 0]);
  if (!a?.choice && !a?.blanks?.length) return JSON.stringify(sentences);
  return JSON.stringify({ sentences, choice: a.choice ?? null, blanks: a.blanks ?? [] });
};

/** Digest of an empty or missing answer. */
export const EMPTY_DIGEST = sha256(canonicalAnswer(undefined));

export function answerDigest(a: Answer | undefined): string {
  return sha256(canonicalAnswer(a));
}

// Answers are replaced, never changed in place, by the engine, so a digest can be cached per object.
const cache = new WeakMap<Answer, string>();
function cachedDigest(a: Answer | undefined): string {
  if (!a) return EMPTY_DIGEST;
  let d = cache.get(a);
  if (d === undefined) cache.set(a, (d = answerDigest(a)));
  return d;
}

const entryHash = (prev: string, e: Pick<AuditEntry, 'seq' | 't' | 'kind' | 'qid' | 'digest'>) =>
  sha256(prev + JSON.stringify([e.seq, e.t, e.kind, e.qid, e.digest]));

type Questions = Paper | string[];
const idsOf = (q: Questions): string[] => (Array.isArray(q) ? q : q.questions.map((x) => x.id));
const labelOf = (q: Questions, i: number): string => (Array.isArray(q) ? `question ${i + 1}` : sheetName(q.questions[i]));

function append(session: SessionState, kind: string, qid: string, digest: string, t: number): AuditEntry {
  const chain = (session.audit ??= []);
  const last = chain[chain.length - 1];
  const base = { seq: chain.length + 1, t, kind, qid, digest };
  const entry: AuditEntry = { ...base, prev: last ? last.hash : GENESIS, hash: entryHash(last ? last.hash : GENESIS, base) };
  chain.push(entry);
  return entry;
}

/** Latest recorded digest per question (questions never recorded are absent). */
function lastDigests(chain: AuditEntry[], ids: string[]): Map<string, string> {
  const want = new Set(ids);
  const found = new Map<string, string>();
  for (let i = chain.length - 1; i >= 0 && found.size < want.size; i--) {
    const e = chain[i];
    if (want.has(e.qid) && !found.has(e.qid)) found.set(e.qid, e.digest);
  }
  return found;
}

/**
 * Append one entry for each question whose answer differs from its latest entry (a question with no
 * entry counts as empty). Returns the entries added.
 */
export function recordChanges(session: SessionState, questions: Questions, kind: string, t: number): AuditEntry[] {
  const ids = idsOf(questions);
  const last = lastDigests(session.audit ?? [], ids);
  const added: AuditEntry[] = [];
  for (const id of ids) {
    const d = cachedDigest(session.answers[id]);
    if (d !== (last.get(id) ?? EMPTY_DIGEST)) added.push(append(session, kind, id, d, t));
  }
  if (!session.audit) session.audit = [];
  return added;
}

const paperDigest = (ids: string[], digestOf: (id: string) => string) => sha256(JSON.stringify(ids.map(digestOf)));

/** Choice groups are recorded under this id prefix, so they never collide with a question id. */
const CHOICE = 'choice:';
const choiceDigest = (qid: string | undefined) => sha256(qid ?? '');
const choicesCanon = (c: SessionState['choices']) => JSON.stringify(Object.entries(c ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Record the student's choice of which alternative is marked (internal choice; DECISIONS #47). */
export function recordChoice(session: SessionState, group: string, qid: string | undefined, t: number): AuditEntry {
  return append(session, 'choice', CHOICE + group, choiceDigest(qid), t);
}

/**
 * Record any pending changes, then a `submit` entry over all question digests (and, when the student made any
 * choices between alternatives, those choices too; papers without choices keep the earlier digest form).
 */
export function recordSubmit(session: SessionState, questions: Questions, t: number): AuditEntry {
  recordChanges(session, questions, 'change', t);
  const ids = idsOf(questions);
  const answers = paperDigest(ids, (id) => cachedDigest(session.answers[id]));
  const digest = Object.keys(session.choices ?? {}).length ? sha256(answers + choicesCanon(session.choices)) : answers;
  return append(session, 'submit', '*', digest, t);
}

/** "7F3A-91C2-0B4D": the first 12 hex digits of a hash, for reading aloud or writing down. */
export const shortCode = (hash: string): string =>
  hash ? hash.slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, '$1-') : '';

export interface AuditResult {
  ok: boolean;
  /** False for a session made before the record existed. */
  recorded: boolean;
  entries: number;
  /** Entries that record an answer change (not submit entries). */
  changes: number;
  head: string;
  code: string;
  problems: string[];
  /** Answer changes recorded after the last submit entry (allowed, but worth knowing). */
  changesAfterSubmit: number;
}

/** Check the chain link by link, then check each answer against its last recorded version. */
export function verifyAudit(questions: Questions, session: SessionState): AuditResult {
  const problems: string[] = [];
  const chain = session.audit;
  const breaks = session.integrity?.breaks ?? [];
  const breakProblems = breaks.map(
    (b) =>
      `The server was sent a record that did not continue the one it held (at ${new Date(b.at).toISOString()}: it held ${b.storedLength} entries, it was sent ${b.receivedLength}).`,
  );
  if (!Array.isArray(chain)) {
    return { ok: false, recorded: false, entries: 0, changes: 0, head: '', code: '', problems: ['No record: this session predates the answer record.', ...breakProblems], changesAfterSubmit: 0 };
  }
  let prev = GENESIS;
  let lastSubmit = -1;
  chain.forEach((e, i) => {
    const n = i + 1;
    if (e.prev !== prev) problems.push(`Entry ${n}: the link to the entry before it is broken (an entry was removed, added or reordered).`);
    if (e.seq !== n) problems.push(`Entry ${n}: it is numbered ${e.seq}, expected ${n}.`);
    if (entryHash(e.prev, e) !== e.hash) problems.push(`Entry ${n}: its contents do not match its hash (the entry was edited).`);
    if (e.kind === 'submit') lastSubmit = i;
    prev = e.hash;
  });
  const ids = idsOf(questions);
  const last = lastDigests(chain, ids);
  ids.forEach((id, i) => {
    if (answerDigest(session.answers[id]) !== (last.get(id) ?? EMPTY_DIGEST)) {
      problems.push(`The answer to ${labelOf(questions, i)} does not match its last recorded version.`);
    }
  });
  // choices between alternatives must match their last recorded version too
  const recordedChoice = new Map<string, string>();
  for (const e of chain) if (e.qid.startsWith(CHOICE)) recordedChoice.set(e.qid.slice(CHOICE.length), e.digest);
  const groups = new Set([...recordedChoice.keys(), ...Object.keys(session.choices ?? {})]);
  for (const g of groups) {
    if (choiceDigest(session.choices?.[g]) !== (recordedChoice.get(g) ?? choiceDigest(undefined))) {
      const names = Array.isArray(questions) ? [] : questions.questions.filter((q) => q.choiceGroup === g).map(sheetName);
      problems.push(`The choice between ${names.length ? names.join(' and ') : 'alternatives'} does not match its last recorded version.`);
    }
  }
  if (session.submitted && lastSubmit < 0) problems.push('The session is marked submitted but the record has no submit entry.');
  problems.push(...breakProblems);
  const head = chain.length ? chain[chain.length - 1].hash : '';
  const changesAfterSubmit = lastSubmit < 0 ? 0 : chain.slice(lastSubmit + 1).filter((e) => e.kind !== 'submit').length;
  const changes = chain.filter((e) => e.kind !== 'submit' && e.kind !== 'choice').length;
  return { ok: problems.length === 0, recorded: true, entries: chain.length, changes, head, code: shortCode(head), problems, changesAfterSubmit };
}

// ---------- server side ----------
/**
 * The server's check on every save. The incoming session is always kept (never lose answers), but if the
 * stored copy has a record and the incoming record does not start with exactly the stored entries, a break
 * is noted. `integrity` is server-owned: whatever the client sent is replaced by the stored value.
 * Only call this for a save that will actually replace the stored copy.
 */
export function checkContinuation(stored: SessionState | null, incoming: SessionState, now: number): SessionState {
  const { integrity: _ignored, ...rest } = incoming;
  let integrity = stored?.integrity;
  const held = stored?.audit;
  if (held?.length) {
    const got = Array.isArray(incoming.audit) ? incoming.audit : [];
    const continues = got.length >= held.length && held.every((e, i) => got[i]?.hash === e.hash);
    if (!continues) {
      integrity = { breaks: [...(integrity?.breaks ?? []), { at: now, storedLength: held.length, receivedLength: got.length }] };
    }
  }
  return integrity ? { ...rest, integrity } : rest;
}
