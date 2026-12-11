// JSON file store. Chosen over SQLite to avoid native builds in Docker (see docs/DECISIONS.md).
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Paper, SessionState } from '../../shared/types';
import { SAMPLE_PAPER, SAMPLE_MIXED_PAPER } from '../../shared/sample-paper';

const BUILT_IN = [SAMPLE_PAPER, SAMPLE_MIXED_PAPER];

const DATA = path.resolve(process.env.DATA_DIR || 'data');
const SAFE = /^[A-Za-z0-9_-]{1,80}$/;
export const safeId = (id: string) => {
  if (!SAFE.test(id)) throw Object.assign(new Error('bad id'), { status: 400 });
  return id;
};

async function writeAtomic(file: string, data: string | Buffer) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`; // unique: two saves at once never share a temp file
  await fs.writeFile(tmp, data);
  await fs.rename(tmp, file);
}
async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function listPapers(): Promise<Paper[]> {
  const dir = path.join(DATA, 'papers');
  await fs.mkdir(dir, { recursive: true });
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
  const papers = (await Promise.all(files.map((f) => readJson<Paper>(path.join(dir, f))))).filter(Boolean) as Paper[];
  for (const b of [...BUILT_IN].reverse()) if (!papers.find((p) => p.id === b.id)) papers.unshift(b);
  return papers;
}
export async function getPaper(id: string): Promise<Paper | null> {
  const builtIn = BUILT_IN.find((b) => b.id === id);
  if (builtIn) return (await readJson<Paper>(path.join(DATA, 'papers', `${id}.json`))) ?? builtIn;
  return readJson<Paper>(path.join(DATA, 'papers', `${safeId(id)}.json`));
}
export async function savePaper(p: Paper) {
  await writeAtomic(path.join(DATA, 'papers', `${safeId(p.id)}.json`), JSON.stringify(p, null, 2));
}

export async function listSessions(): Promise<SessionState[]> {
  const dir = path.join(DATA, 'sessions');
  await fs.mkdir(dir, { recursive: true });
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith('.json'));
  const all = (await Promise.all(files.map((f) => readJson<SessionState>(path.join(dir, f))))).filter(Boolean) as SessionState[];
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}
/**
 * Run read-modify-write steps on one session one at a time (a student's save and a supervisor's review can
 * arrive together; neither may lose the other's change).
 */
const sessionLocks = new Map<string, Promise<unknown>>();
export function withSession<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = sessionLocks.get(id) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  sessionLocks.set(id, tail);
  void tail.then(() => {
    if (sessionLocks.get(id) === tail) sessionLocks.delete(id);
  });
  return run;
}

export const getSession = (id: string) => readJson<SessionState>(path.join(DATA, 'sessions', `${safeId(id)}.json`));
export async function saveSession(s: SessionState) {
  const cur = await getSession(s.id);
  if (cur && cur.updatedAt > s.updatedAt) return cur; // never overwrite newer with older
  await writeAtomic(path.join(DATA, 'sessions', `${safeId(s.id)}.json`), JSON.stringify(s));
  return s;
}
export async function deleteSession(id: string) {
  await fs.rm(path.join(DATA, 'sessions', `${safeId(id)}.json`), { force: true });
  await fs.rm(path.join(DATA, 'audio', safeId(id)), { recursive: true, force: true });
}

const audioPath = (sid: string, pid: string) => path.join(DATA, 'audio', safeId(sid), `${safeId(pid)}.wav`);
export const saveAudio = (sid: string, pid: string, buf: Buffer) => writeAtomic(audioPath(sid, pid), buf);
export async function readAudio(sid: string, pid: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(audioPath(sid, pid));
  } catch {
    return null;
  }
}

// Settings: the Sarvam key pasted in the app. Stored only on this server, readable only by its user.
const settingsPath = () => path.join(DATA, 'settings.json');
export async function readSettings(): Promise<{ sarvamKey?: string }> {
  return (await readJson<{ sarvamKey?: string }>(settingsPath())) ?? {};
}
export async function writeSettings(s: { sarvamKey?: string }) {
  await fs.mkdir(DATA, { recursive: true });
  await writeAtomic(settingsPath(), JSON.stringify(s));
  await fs.chmod(settingsPath(), 0o600).catch(() => undefined);
}
