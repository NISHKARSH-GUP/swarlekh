import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sarvamKey, sarvamStt, sarvamTts, KeyMissingError } from './sarvam';
import * as store from './store';
import type { Paper, SessionState } from '../../shared/types';

try {
  process.loadEnvFile?.('.env');
} catch {
  /* no .env: that is fine, the app runs without keys */
}

const app = express();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024 } });
app.use(express.json({ limit: '4mb' }));

type H = (req: Request, res: Response) => Promise<unknown>;
const wrap = (fn: H) => (req: Request, res: Response, next: NextFunction) => fn(req, res).catch(next);

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, sarvam: Boolean(sarvamKey()) });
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
    const r = await sarvamStt(req.file.buffer, req.file.mimetype || 'audio/wav', {
      languageCode: req.body.language || undefined,
      keyterms,
    });
    res.json({ text: r.transcript, languageCode: r.languageCode, ms: r.ms, raw: r.raw });
  }),
);

app.post(
  '/api/tts',
  wrap(async (req, res) => {
    const { text, language = 'en-IN', pace = 1 } = req.body ?? {};
    if (!text || typeof text !== 'string') return res.status(400).json({ error: 'no_text' });
    const audio = await sarvamTts(text, language, Number(pace) || 1);
    res.type('audio/mpeg').send(audio);
  }),
);

app.get('/api/papers', wrap(async (_req, res) => res.json(await store.listPapers())));
app.get(
  '/api/papers/:id',
  wrap(async (req, res) => {
    const p = await store.getPaper(String(req.params.id));
    return p ? res.json(p) : res.status(404).json({ error: 'not_found' });
  }),
);
app.post(
  '/api/papers',
  wrap(async (req, res) => {
    const p = req.body as Paper;
    if (!p?.id || !p.title || !Array.isArray(p.questions)) return res.status(400).json({ error: 'invalid' });
    await store.savePaper(p);
    res.json(p);
  }),
);

app.get('/api/sessions', wrap(async (_req, res) => res.json(await store.listSessions())));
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
    res.json(await store.saveSession(s));
  }),
);
app.post(
  '/api/sessions/:id/review',
  wrap(async (req, res) => {
    const s = await store.getSession(String(req.params.id));
    if (!s) return res.status(404).json({ error: 'not_found' });
    const n = req.body?.uncorrectedErrors;
    s.review = {
      uncorrectedErrors: Number.isInteger(n) && n >= 0 ? n : undefined,
      note: typeof req.body?.note === 'string' ? req.body.note.slice(0, 2000) : s.review?.note,
    };
    await store.saveSession({ ...s, updatedAt: Math.max(s.updatedAt + 1, Date.now()) });
    res.json(s.review);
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
  const ROUTES = new Set(['/', '/write', '/supervisor', '/demo']);
  app.get(/.*/, (req, res) => {
    const p = req.path.replace(/\/+$/, '') || '/';
    const known = ROUTES.has(p) || p.startsWith('/supervisor/');
    res.status(known ? 200 : 404).sendFile(path.join(webDir, 'index.html'));
  });
}

app.use((err: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof KeyMissingError) return res.status(503).json({ error: 'key_not_set', message: 'Sarvam key not set' });
  const status = err.status && err.status >= 400 && err.status < 600 ? err.status : 500;
  console.error('[error]', err.message);
  res.status(status === 403 || status === 401 ? 502 : status).json({ error: 'upstream', message: err.message });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => {
  console.log(`Swarlekh on http://localhost:${port}  (Sarvam key ${sarvamKey() ? 'set' : 'not set: browser fallback'})`);
});
