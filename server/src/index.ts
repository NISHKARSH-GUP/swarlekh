import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { sarvamKey, sarvamStt, sarvamTts, KeyMissingError, setSavedKey, keySource, keyHint, hasEnvKey, requestKey } from './sarvam';
import * as store from './store';
import { loadUsage, allowServerKey, recordServerSpend, markExhausted, markWorking, claimRecheck, usageSummary, sttCost, ttsCost, forKey } from './usage';
import type { Paper, SessionState } from '../../shared/types';
import { checkContinuation } from '../../shared/audit';
import { roomSummary, byNewest } from '../../shared/room';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* no .env: that is fine, the app runs without keys */
}

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
app.use(express.json({ limit: '4mb' }));
// behind a hosting proxy, set TRUST_PROXY=1 so request addresses (used by the key-check rate limit) are real
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));

type H = (req: Request, res: Response) => Promise<unknown>;

/** Hosted demo: the server's key is the creator's, shared with visitors (set SARVAM_KEY_IS_SHARED=1 there). */
const sharedKey = () => process.env.SARVAM_KEY_IS_SHARED === '1';
/**
 * Which key pays for this request: the visitor's own (header), else the server's (metered; no limits).
 * Returns null and answers 503 when the server's key may not be used now.
 */
function payer(req: Request, res: Response): { key?: string; meter?: (credits: number) => void; ok?: () => void } | null {
  const own = requestKey(req.headers['x-sarvam-key']);
  if (own) return { key: own };
  if (!sarvamKey()) return {}; // no key at all: the handler reports key_not_set
  forKey(sarvamKey());
  if (!allowServerKey().ok && !claimRecheck()) {
    res.status(503).json({ error: 'creator_exhausted', message: 'The speech credits on this server’s key are used up. Add your own Sarvam key on the Speech key page.' });
    return null;
  }
  return { meter: (credits) => recordServerSpend(credits), ok: markWorking };
}
/**
 * Seconds of audio in a request: exact for WAV. Otherwise the length the browser reports, but never less than
 * the file size suggests (about 4 kB a second for compressed speech) or 1 s, so the estimate cannot be talked down.
 */
function audioSeconds(buf: Buffer, mime: string, reported: unknown) {
  if (mime.includes('wav') && buf.length > 44) return (buf.length - 44) / 32000; // 16 kHz, 16-bit mono
  const r = Number(reported);
  return Math.min(30, Math.max(Number.isFinite(r) && r > 0 ? r : 3, buf.length / 4000, 1));
}
/** A /api/settings/key request comes from this computer: a loopback peer, or Docker's port published on loopback only. */
const IN_DOCKER = existsSync('/.dockerenv');
const loopbackPeer = (req: Request) => {
  const a = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
  return a === '127.0.0.1' || a === '::1' || (isIP(a) === 4 && a.startsWith('127.'));
};
/** The fields every reader of a session relies on (the exam room, the sheet, the benchmark). */
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown) => typeof v === 'string';
/**
 * A session the pages can show: the top-level fields, and every answer and log entry in the shape the answer sheet
 * reads (one malformed answer would otherwise blank the supervisor's pages for everyone).
 */
function sessionShapeOk(s: SessionState): boolean {
  if (!obj(s) || !str(s.paperId) || !obj(s.answers) || !obj(s.pieces) || !Array.isArray(s.log)) return false;
  if (!num(s.createdAt) || !num(s.updatedAt) || !num(s.currentQuestion)) return false;
  const answerOk = (a: unknown) =>
    obj(a) && Array.isArray(a.sentences) &&
    a.sentences.every((x: unknown) => obj(x) && str(x.id) && Array.isArray(x.parts) && x.parts.every((p: unknown) => obj(p) && str(p.text))) &&
    (a.choice === undefined || str(a.choice)) &&
    (a.blanks === undefined || (Array.isArray(a.blanks) && a.blanks.every(str)));
  return (
    Object.values(s.answers).every(answerOk) &&
    Object.values(s.pieces).every((p) => obj(p) && str(p.id) && str(p.questionId)) &&
    s.log.every((e) => obj(e) && num(e.t) && str(e.type))
  );
}
/** A paper the pages can show: a title and numbered questions with text (options and labels as text). */
function paperShapeOk(p: Paper): boolean {
  if (!obj(p) || !str(p.id) || !p.id || !str(p.title) || !p.title.trim() || !Array.isArray(p.questions)) return false;
  return p.questions.every(
    (q) =>
      obj(q) && str(q.id) && str(q.text) && num(q.number) && num(q.marks) &&
      (q.options === undefined || (Array.isArray(q.options) && q.options.every(str))) &&
      (q.label === undefined || str(q.label)) && (q.choiceGroup === undefined || str(q.choiceGroup)),
  );
}
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

// ---- Speech key page ----
// Only from this computer: the Host the browser used must be localhost (also blocks other sites' forms,
// since cross-site requests to this JSON API need a matching Origin). ALLOW_REMOTE_SETTINGS=1 lifts it.
// The Host header alone can be faked by anyone who can reach the port, so the connection itself must come from
// this computer too. In Docker every connection arrives from the bridge, so there the guarantee comes from
// publishing the port on 127.0.0.1 only (docker-compose.yml).
const isLocal = (req: Request) => {
  if (process.env.ALLOW_REMOTE_SETTINGS === '1') return true;
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const origin = req.headers.origin;
  const originOk = !origin || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
  return ['localhost', '127.0.0.1', '::1'].includes(host) && originOk && (IN_DOCKER || loopbackPeer(req));
};
app.get('/api/settings', (req, res) => {
  const shared = sharedKey() && keySource() === 'env';
  res.json({
    sarvam: Boolean(sarvamKey()),
    source: keySource(),
    hint: shared ? null : keyHint(), // never hint at the creator's key on a public site
    envKey: hasEnvKey(),
    canEdit: isLocal(req),
    shared,
    usage: sarvamKey() ? (forKey(sarvamKey()), usageSummary()) : null,
  });
});
app.post(
  '/api/settings/key',
  wrap(async (req, res) => {
    if (!isLocal(req)) return res.status(403).json({ error: 'local_only', message: 'The key can only be set from this computer (localhost).' });
    const key = String(req.body?.key ?? '').trim();
    if (!/^[\w-]{16,200}$/.test(key)) return res.status(400).json({ error: 'format', message: 'That does not look like a Sarvam API key.' });
    try {
      await sarvamTts('Ok.', 'en-IN', 1, key); // one tiny call proves the key works
    } catch (e) {
      const st = (e as { status?: number }).status;
      return res.status(400).json({ error: 'rejected', message: st === 403 || st === 401 ? 'Sarvam rejected this key.' : `Could not check the key with Sarvam (${(e as Error).message}).` });
    }
    await store.writeSettings({ sarvamKey: key });
    setSavedKey(key);
    forKey(key);
    markWorking(); // the key just worked: if this account was marked used up (and has been topped up), it is not
    res.json({ sarvam: true, source: keySource(), hint: keyHint() });
  }),
);
// Check a visitor's own key before their browser keeps it. One tiny Sarvam call; the key is not stored.
const checks = new Map<string, number[]>();
app.post(
  '/api/settings/check-key',
  wrap(async (req, res) => {
    const ip = req.ip ?? 'x';
    const recent = (checks.get(ip) ?? []).filter((t) => Date.now() - t < 60000);
    if (recent.length >= 10) return res.status(429).json({ error: 'slow_down', message: 'Too many checks. Wait a minute and try again.' });
    checks.set(ip, [...recent, Date.now()]);
    const key = requestKey(req.body?.key);
    if (!key) return res.status(400).json({ error: 'format', message: 'That does not look like a Sarvam API key.' });
    try {
      await sarvamTts('Ok.', 'en-IN', 1, key);
    } catch (e) {
      const st = (e as { status?: number }).status;
      return res.status(400).json({ error: 'rejected', message: st === 403 || st === 401 ? 'Sarvam rejected this key.' : 'Could not check the key with Sarvam. Try again.' });
    }
    res.json({ ok: true });
  }),
);

app.delete(
  '/api/settings/key',
  wrap(async (req, res) => {
    if (!isLocal(req)) return res.status(403).json({ error: 'local_only' });
    await store.writeSettings({});
    setSavedKey(undefined);
    res.json({ sarvam: Boolean(sarvamKey()), source: keySource(), hint: keyHint(), envKey: hasEnvKey() });
  }),
);

app.get('/api/health', (_req, res) => {
  if (sarvamKey()) forKey(sarvamKey());
  // used up a while ago: one tiny request checks whether the account has been topped up (answers the next visit)
  if (sarvamKey() && claimRecheck()) {
    sarvamTts('Ok.', 'en-IN', 1, undefined, undefined, () => recordServerSpend(ttsCost(3))).then(markWorking, () => undefined);
  }
  const u = sarvamKey() ? usageSummary() : null;
  // a server key whose credits are used up does not count: clients then fall back or ask for their own key
  res.json({ ok: true, sarvam: Boolean(sarvamKey()) && !u?.exhausted, shared: sharedKey() && keySource() === 'env' });
});

app.post(
  '/api/stt',
  upload.single('file'),
  wrap(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'no_file' });
    let keyterms: string[] = [];
    try {
      keyterms = JSON.parse(String(req.body.keyterms || '[]'));
    } catch {
      /* ignore */
    }
    const p = payer(req, res);
    if (!p) return;
    const secs = audioSeconds(req.file.buffer, req.file.mimetype || '', req.body.seconds);
    const r = await sarvamStt(req.file.buffer, req.file.mimetype || 'audio/wav', {
      languageCode: req.body.language || undefined,
      keyterms,
      key: p.key, // the visitor's own key, used for this request only
      onAttempt: p.meter && (() => p.meter!(sttCost(secs))),
    });
    p.ok?.();
    res.json({ text: r.transcript, languageCode: r.languageCode, ms: r.ms, raw: r.raw });
  }),
);

app.post(
  '/api/tts',
  wrap(async (req, res) => {
    const { text, language = 'en-IN', pace = 1 } = req.body ?? {};
    if (!text || typeof text !== 'string') return res.status(400).json({ error: 'no_text' });
    const p = payer(req, res);
    if (!p) return;
    const t = text.slice(0, 2500);
    const audio = await sarvamTts(t, language, Number(pace) || 1, p.key, undefined, p.meter && (() => p.meter!(ttsCost(t.length))));
    p.ok?.();
    res.type('audio/mpeg').send(audio);
  }),
);

// a paper file the pages could not show (saved before the shape check, or edited by hand) is left out of the list
app.get('/api/papers', wrap(async (_req, res) => res.json((await store.listPapers()).filter(paperShapeOk))));
app.get(
  '/api/papers/:id',
  wrap(async (req, res) => {
    const p = await store.getPaper(String(req.params.id));
    if (p && !paperShapeOk(p)) return res.status(422).json({ error: 'invalid', message: 'This paper file could not be read.' });
    return p ? res.json(p) : res.status(404).json({ error: 'not_found' });
  }),
);
app.post(
  '/api/papers',
  wrap(async (req, res) => {
    const p = req.body as Paper;
    if (!paperShapeOk(p)) return res.status(400).json({ error: 'invalid', message: 'Not a paper.' });
    await store.savePaper(p);
    res.json(p);
  }),
);

// Exam-room view: a small summary per session (no answers or logs), newest first. Polled by the supervisor's page.
app.get(
  '/api/room',
  wrap(async (_req, res) => {
    const sessions = (await store.listSessions()).filter(sessionShapeOk).sort(byNewest);
    const papers = new Map<string, Paper | null>();
    for (const id of new Set(sessions.map((s) => s.paperId))) papers.set(id, await store.getPaper(id).catch(() => null));
    const now = Date.now();
    // one damaged session file must not take the room view down for every candidate
    const rows = sessions.flatMap((s) => {
      try {
        return [roomSummary(papers.get(s.paperId) ?? null, s, now)];
      } catch {
        return [];
      }
    });
    res.set('cache-control', 'no-store').json(rows);
  }),
);
// a damaged session file (or one saved before the shape check) is left out rather than breaking the supervisor's page
app.get('/api/sessions', wrap(async (_req, res) => res.json((await store.listSessions()).filter(sessionShapeOk))));
app.get(
  '/api/sessions/:id',
  wrap(async (req, res) => {
    const s = await store.getSession(String(req.params.id));
    return s ? res.json(s) : res.status(404).json({ error: 'not_found' });
  }),
);
app.put(
  '/api/sessions/:id',
  wrap(async (req, res) => {
    const s = req.body as SessionState;
    if (s?.id !== req.params.id) return res.status(400).json({ error: 'id_mismatch' });
    if (!sessionShapeOk(s)) return res.status(400).json({ error: 'invalid', message: 'Not a session.' });
    const saved = await store.withSession(s.id, async () => {
      const stored = await store.getSession(s.id);
      if (stored && stored.updatedAt > s.updatedAt) return stored; // older copy: kept out, as saveSession does
      // Always save the student's answers; note it if the answer record does not continue the stored one.
      // The supervisor's review is server-owned: the student's copy never carries or replaces it.
      const next = checkContinuation(stored, s, Date.now());
      const { review: _r, ...rest } = next;
      return store.saveSession(stored?.review ? { ...rest, review: stored.review } : rest);
    });
    res.json(saved);
  }),
);
app.post(
  '/api/sessions/:id/review',
  wrap(async (req, res) => {
    const id = store.safeId(String(req.params.id));
    const review = await store.withSession(id, async () => {
      const s = await store.getSession(id);
      if (!s) return null;
      const n = req.body?.uncorrectedErrors;
      s.review = {
        uncorrectedErrors: Number.isInteger(n) && n >= 0 ? n : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 2000) : s.review?.note,
      };
      // s is the stored copy, so its answer record and integrity notes are carried over as they are. updatedAt is
      // the student's clock and is left alone: moving it to the server's clock would make the student's next
      // save look older and be dropped. (Student saves keep the stored review, so nothing is lost either way.)
      await store.saveSession(s);
      return s.review;
    });
    return review ? res.json(review) : res.status(404).json({ error: 'not_found' });
  }),
);
app.delete(
  '/api/sessions/:id',
  wrap(async (req, res) => {
    await store.deleteSession(String(req.params.id));
    res.json({ ok: true });
  }),
);
app.put(
  '/api/sessions/:id/audio/:piece',
  express.raw({ type: '*/*', limit: '8mb' }),
  wrap(async (req, res) => {
    await store.saveAudio(String(req.params.id), String(req.params.piece), req.body as Buffer);
    res.json({ ok: true });
  }),
);
app.get(
  '/api/sessions/:id/audio/:piece',
  wrap(async (req, res) => {
    const buf = await store.readAudio(String(req.params.id), String(req.params.piece));
    return buf ? res.type('audio/wav').send(buf) : res.status(404).end();
  }),
);

app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

// Static web app (production). In dev, Vite serves the client and proxies /api here.
const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = [path.resolve(here, '../web'), path.resolve('dist/web')].find((d) => existsSync(path.join(d, 'index.html')));
if (webDir) {
  app.use(express.static(webDir, { index: false, maxAge: '1h' }));
  const ROUTES = new Set(['/', '/write', '/supervisor', '/demo', '/settings']);
  app.get(/.*/, (req, res) => {
    const p = req.path.replace(/\/+$/, '') || '/';
    const known = ROUTES.has(p) || p.startsWith('/supervisor/');
    res.status(known ? 200 : 404).sendFile(path.join(webDir, 'index.html'));
  });
}

app.use((err: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof KeyMissingError) return res.status(503).json({ error: 'key_not_set', message: 'Sarvam key not set' });
  if (err.status === 402) {
    if (requestKey(req.headers['x-sarvam-key'])) return res.status(402).json({ error: 'own_key_empty', message: 'The Sarvam account for the key in this browser has no credits left.' });
    markExhausted();
    return res.status(503).json({ error: 'creator_exhausted', message: 'The free speech credits for this demo are used up. Add your own Sarvam key on the Speech key page.' });
  }
  if (err.status === 401 || err.status === 403) {
    if (requestKey(req.headers['x-sarvam-key'])) return res.status(401).json({ error: 'key_rejected', message: 'Sarvam rejected the key saved in this browser.' });
    // the server's own key: not a network problem, so say so instead of letting the browser retry forever
    console.error('[error] Sarvam rejected the server key');
    return res.status(503).json({ error: 'server_key_rejected', message: 'Sarvam rejected the speech key on this server.' });
  }
  // Sarvam's own failures (5xx) go out as 502, so the page treats them as a passing outage (retry), never as a
  // missing key (503)
  const status = err.status && err.status >= 400 && err.status < 600 ? (err.status >= 500 ? 502 : err.status) : 500;
  console.error('[error]', err.message);
  // upstream messages are passed on; our own failures (500) are not, so file paths and internals never leave the server
  res.status(status).json({ error: status === 500 ? 'internal' : 'upstream', message: status === 500 ? 'Something went wrong on the server.' : err.message });
});

const port = Number(process.env.PORT) || 3000;
await store.readSettings().then((st) => setSavedKey(st.sarvamKey)).catch(() => undefined);
await loadUsage();
app.listen(port, () => {
  console.log(`Swarlekh on http://localhost:${port}  (Sarvam key ${sarvamKey() ? 'set' : 'not set: browser fallback'})`);
});
