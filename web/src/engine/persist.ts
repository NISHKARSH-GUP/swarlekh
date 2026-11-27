// Local-first persistence. State goes to localStorage synchronously on every change; audio goes to
// IndexedDB before transcription. Both sync to the server with retry, so a dropped connection loses nothing.
import type { SessionState, Answer } from '../../../shared/types';
import type { HistoryEntry } from '../../../shared/document';

/** One undo step: the answer of one question before and after (see Snap in engine.ts). */
type Step = { qid: string; answer: Answer };

export interface Saved {
  session: SessionState;
  history?: { past: HistoryEntry<Step>[]; future: HistoryEntry<Step>[] };
}

const LS = (id: string) => `swarlekh.session.${id}`;
export const CURRENT_KEY = 'swarlekh.current';

export function saveLocal(s: Saved) {
  try {
    localStorage.setItem(LS(s.session.id), JSON.stringify(s));
    localStorage.setItem(CURRENT_KEY, s.session.id);
  } catch {
    // quota: drop history first, keep the answer
    try {
      localStorage.setItem(LS(s.session.id), JSON.stringify({ session: s.session }));
    } catch {
      /* nothing more we can do locally; server copy still syncs */
    }
  }
}
export function loadLocal(id: string): Saved | null {
  try {
    const raw = localStorage.getItem(LS(id));
    return raw ? (JSON.parse(raw) as Saved) : null;
  } catch {
    return null;
  }
}
export function forgetLocal(id: string) {
  localStorage.removeItem(LS(id));
  if (localStorage.getItem(CURRENT_KEY) === id) localStorage.removeItem(CURRENT_KEY);
}

// ---------- IndexedDB audio ----------
interface AudioRow {
  pieceId: string;
  sessionId: string;
  blob: Blob;
  uploaded: boolean;
}
let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('swarlekh', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('audio', { keyPath: 'pieceId' }).createIndex('session', 'sessionId');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }));
}
function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const req = fn(d.transaction('audio', mode).objectStore('audio'));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}
export const putAudio = (row: AudioRow) => tx('readwrite', (s) => s.put(row)).catch(() => undefined);
export const getAudio = (pieceId: string) => tx<AudioRow | undefined>('readonly', (s) => s.get(pieceId)).catch(() => undefined);
export async function pendingUploads(sessionId: string): Promise<AudioRow[]> {
  const all = await tx<AudioRow[]>('readonly', (s) => s.index('session').getAll(sessionId)).catch(() => []);
  return all.filter((r) => !r.uploaded);
}
export async function deleteSessionAudio(sessionId: string) {
  const all = await tx<AudioRow[]>('readonly', (s) => s.index('session').getAll(sessionId)).catch(() => []);
  await Promise.all(all.map((r) => tx('readwrite', (s) => s.delete(r.pieceId)).catch(() => undefined)));
}

// ---------- server sync with retry ----------
export class ServerSync {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private latest: SessionState | null = null;
  private backoff = 1000;
  online = true;
  onStatus?: (online: boolean, pending: number) => void;
  private uploading = new Set<string>();

  constructor(private enabled = true) {
    if (enabled && typeof window !== 'undefined') {
      // the debounce must never lose the last edit when the page closes or reloads
      const flush = () => this.flushNow();
      window.addEventListener('pagehide', flush);
      document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
    }
  }

  /** Send the latest state immediately; survives page unload (keepalive). */
  flushNow() {
    const s = this.latest;
    if (!s || !this.timer) return;
    clearTimeout(this.timer);
    this.timer = null;
    const body = JSON.stringify(s);
    // keepalive bodies are capped at 64 KB; larger sessions resync on next load (boot compares versions)
    void fetch(`/api/sessions/${s.id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: body.length < 60000,
    }).catch(() => undefined);
  }

  scheduleSession(s: SessionState) {
    this.latest = s;
    if (!this.enabled) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flushSession(), 400);
  }

  private async flushSession() {
    const s = this.latest;
    if (!s) return;
    try {
      const r = await fetch(`/api/sessions/${s.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(s),
      });
      if (!r.ok) throw new Error(String(r.status));
      this.timer = null;
      this.setOnline(true);
      this.backoff = 1000;
    } catch {
      this.setOnline(false);
      this.timer = setTimeout(() => void this.flushSession(), this.backoff);
      this.backoff = Math.min(this.backoff * 2, 15000);
    }
  }

  async uploadAudio(sessionId: string, pieceId: string, blob: Blob, attempt = 0): Promise<boolean> {
    if (!this.enabled || this.uploading.has(pieceId)) return false;
    this.uploading.add(pieceId);
    try {
      const r = await fetch(`/api/sessions/${sessionId}/audio/${pieceId}`, { method: 'PUT', body: blob });
      if (!r.ok) throw new Error(String(r.status));
      await putAudio({ pieceId, sessionId, blob, uploaded: true });
      this.setOnline(true);
      return true;
    } catch {
      this.setOnline(false);
      // keep trying until it lands; the audio is safe in IndexedDB meanwhile
      setTimeout(() => void this.uploadAudio(sessionId, pieceId, blob, attempt + 1), Math.min(1000 * 2 ** attempt, 30000));
      return false;
    } finally {
      this.uploading.delete(pieceId);
    }
  }

  /** Retry all audio not yet on the server. */
  async retryAudio(sessionId: string) {
    for (const row of await pendingUploads(sessionId)) await this.uploadAudio(sessionId, row.pieceId, row.blob);
  }

  private setOnline(v: boolean) {
    if (v !== this.online) {
      this.online = v;
      this.onStatus?.(v, 0);
    }
  }
}
