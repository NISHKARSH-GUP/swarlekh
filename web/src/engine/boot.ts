// Pick providers by what actually works, restore or create the session, wire capture to the engine.
import type { Paper, SessionState } from '../../../shared/types';
import { newId } from '../../../shared/document';
import { Engine } from './engine';
import { loadLocal, CURRENT_KEY, ServerSync } from './persist';
import { SarvamStt, MockStt, type SttProvider } from '../speech/stt';
import { SarvamTts, BrowserTts, SilentTts, PrerecordedTts, type TtsProvider } from '../speech/tts';
import { MicCapture } from '../speech/capture';
import { BrowserLiveStt } from '../speech/browser-stt';
import { getBrowserKey } from '../speech/browser-key';

export interface Health {
  ok: boolean;
  sarvam: boolean;
  /** Hosted demo: speech uses the creator's key unless the visitor adds their own. */
  shared?: boolean;
}

/** `sarvam` is true when speech can use Sarvam: a key on the server, or the visitor's own key in this tab. */
export async function getHealth(): Promise<Health> {
  const own = Boolean(getBrowserKey());
  try {
    const r = (await (await fetch('/api/health')).json()) as Health;
    return { ...r, sarvam: r.sarvam || own };
  } catch {
    return { ok: false, sarvam: own };
  }
}

export function freshSession(paper: Paper): SessionState {
  const now = Date.now();
  return {
    id: newId('sess'),
    paperId: paper.id,
    createdAt: now,
    updatedAt: now,
    currentQuestion: 0,
    answers: {},
    pieces: {},
    log: [],
    submitted: false,
  };
}

export async function bootEngine(opts: { paperId?: string; sessionId?: string; mock?: boolean; fresh?: boolean }) {
  const health = await getHealth();
  const paperId = opts.paperId ?? new URLSearchParams(window.location.search).get('paper') ?? 'sample-science';
  const res = await fetch(`/api/papers/${paperId}`);
  const body = await res.json().catch(() => ({}));
  // a missing or unreadable paper says so, instead of failing later with a programming error
  if (!res.ok) throw new Error(body?.message ?? (res.status === 404 ? 'This paper was not found. Ask the supervisor for the right link.' : 'The paper could not be loaded.'));
  const paper: Paper = body;

  // restore: explicit id → local → server; newer copy wins
  let saved = null as ReturnType<typeof loadLocal>;
  let localNewer = false;
  const explicitPaper = new URLSearchParams(window.location.search).has('paper');
  const sid = opts.fresh || (explicitPaper && !opts.sessionId) ? undefined : opts.sessionId ?? localStorage.getItem(CURRENT_KEY) ?? undefined;
  if (sid) {
    saved = loadLocal(sid);
    try {
      const r = await fetch(`/api/sessions/${sid}`);
      if (r.ok) {
        const server = (await r.json()) as SessionState;
        if (!saved || server.updatedAt > saved.session.updatedAt) saved = { session: server, history: saved?.history };
        else if (saved.session.updatedAt > server.updatedAt) localNewer = true;
      } else if (r.status === 404 && saved) localNewer = true;
    } catch {
      /* offline: local copy is enough */
    }
  }
  if (saved && saved.session.paperId !== paper.id) saved = null;
  const session = saved?.session ?? freshSession(paper);

  const stt: SttProvider | null = opts.mock ? new MockStt() : health.sarvam ? new SarvamStt() : null;
  const browser: TtsProvider = BrowserTts.available() ? new BrowserTts() : new SilentTts(40);
  const tts: TtsProvider = opts.mock
    ? new SilentTts(0)
    : new PrerecordedTts(health.sarvam ? new SarvamTts(browser) : browser, ['/audio/phrases/manifest.json', '/audio/demo/manifest.json']);

  const sync = new ServerSync(true);
  let engine!: Engine;
  const capture = new MicCapture({
    onSpeechStart: () => {},
    onPiece: (wav, ms, endedAt) => engine.onPiece(wav, ms, endedAt),
    onError: (kind) => {
      engine.micError = kind;
      engine.listening = false;
      void engine.say(
        kind === 'denied'
          ? 'Microphone access was denied. Allow the microphone for this site, or type your answer in the text box.'
          : 'No microphone was found. Type your answer in the text box.',
        'error',
      );
    },
  });
  engine = new Engine({
    paper,
    session,
    history: saved?.history,
    stt,
    tts,
    capture: opts.mock ? null : capture,
    live: !opts.mock && !health.sarvam && BrowserLiveStt.exists() ? new BrowserLiveStt() : undefined,
    sync,
  });
  if (saved) engine.started = false;
  (window as unknown as { swarlekhCapture?: MicCapture }).swarlekhCapture = capture; // for cross-browser tests
  if (localNewer) sync.scheduleSession(session); // the server missed the last edits (closed tab, offline)
  // pre-fetch speech only on keys the visitor controls: on the creator's shared key, every page view would cost credits
  if (health.sarvam && !opts.mock && (!health.shared || getBrowserKey())) engine.prefetchSpeech();
  void engine.recoverPending();
  window.addEventListener('online', () => void engine.recoverPending());
  return { engine, health, restored: Boolean(saved) };
}

/** Demo: real engine, mock recognition, scripted input, nothing saved. `silent` skips audio (headless/CI).
 *  Swarlekh's lines in the demo are pre-recorded in the Sarvam voice, so it sounds right without a key. */
export async function bootDemo(opts: { silent: boolean; brisk?: boolean }) {
  const { createDemo } = await import('../demo/demo');
  const health = await getHealth();
  const paper: Paper = await (await fetch('/api/papers/sample-science')).json();
  const browser: TtsProvider = BrowserTts.available() ? new BrowserTts() : new SilentTts(40);
  const tts: TtsProvider = opts.silent
    ? new SilentTts(8)
    : new PrerecordedTts(health.sarvam ? new SarvamTts(browser) : browser, ['/audio/phrases/manifest.json', '/audio/demo/manifest.json']);
  // the student's lines play in a second recorded voice; anything unrecorded just takes speaking time
  const student = opts.silent ? undefined : new PrerecordedTts(new SilentTts(55), ['/audio/demo-student/manifest.json']);
  const studentSay = student ? (text: string) => student.speak(text, 'en-IN', 1) : undefined;
  const { engine, driver } = createDemo(paper, tts, opts.silent ? { charMs: 4, gapMs: 120 } : opts.brisk ? { charMs: 55, gapMs: 350 } : { charMs: 55, gapMs: 700 }, studentSay);
  const stop = driver.stop.bind(driver);
  driver.stop = () => {
    student?.stop();
    stop();
  };
  return { engine, health, restored: false, driver };
}
