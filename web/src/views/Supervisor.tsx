// Supervisor side: papers, sessions, answer sheet with audio trail, log summary, export, delete.
// No login in this prototype (stated in the README).
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Paper, SessionState, LanguageCode } from '../../../shared/types';
import { LANGUAGES } from '../../../shared/types';
import { parseQuestions, questionCarets } from '../../../shared/paper';
import { summarise, summaryCsv, fmtDuration } from '../../../shared/summary';
import { isStale, roomCounts, type RoomStatus, type RoomSummary } from '../../../shared/room';
import { sentenceText, answerWords } from '../../../shared/document';
import { isAnswered, isObjective, answerText, kindOf, optionLetter } from '../../../shared/objective';
import { verifyAudit, type AuditResult } from '../../../shared/audit';
import { choiceStatus, units, unitsAnswered, alternativesOf } from '../../../shared/choice';
import { deleteSessionAudio, forgetLocal } from '../engine/persist';
import { importPaper } from '../../../shared/import';
import { questionWarnings, paperWarnings } from '../../../shared/review';
import { describeQuestion } from '../../../shared/describe';
import { AI_PROMPT } from '../../../shared/ai-prompt';
import { BrowserTts, SarvamTts, SilentTts, type TtsProvider } from '../speech/tts';

/**
 * Fetch JSON once, or every `pollMs` while `keepPolling(data)` holds. Polling pauses while the tab is hidden
 * and fetches at once when it is shown again. An unchanged response does not re-render. A failed refresh keeps
 * the last good data (`stale` is set) instead of replacing the page with an error.
 */
function useJson<T>(url: string | null, pollMs = 0, keepPolling: (d: T | null) => boolean = () => true) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [tick, setTick] = useState(0);
  const last = useRef<string | null>(null);
  const hasData = useRef(false);
  const keep = useRef(keepPolling);
  keep.current = keepPolling;
  useEffect(() => {
    if (!url) return;
    let alive = true;
    let busy = false; // one request at a time, so showing the tab again never starts a second polling loop
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (d: T | null) => {
      if (alive && pollMs > 0 && !document.hidden && keep.current(d)) timer = setTimeout(load, pollMs);
    };
    const load = () => {
      clearTimeout(timer);
      if (busy) return;
      busy = true;
      fetch(url, { cache: 'no-store' })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`${r.status}`))))
        .then((text) => {
          if (!alive) return;
          setStale(false);
          if (text === last.current) return schedule(JSON.parse(text) as T);
          last.current = text;
          hasData.current = true;
          const d = JSON.parse(text) as T;
          setData(d);
          schedule(d);
        })
        .catch((e) => {
          if (!alive) return;
          if (hasData.current) setStale(true);
          else setError(String(e));
          if (hasData.current) schedule(null);
        })
        .finally(() => {
          busy = false;
        });
    };
    const onVisible = () => {
      if (document.hidden) clearTimeout(timer);
      else load();
    };
    load();
    if (pollMs > 0) document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [url, tick, pollMs]);
  return { data, error, stale, reload: () => setTick((t) => t + 1) };
}

const dt = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const langName = (c: string) => LANGUAGES.find((l) => l.code === c)?.name ?? c;

function SupHeader({ title }: { title: string }) {
  return (
    <header className="sup-header">
      <a href="/" className="brand">Swarlekh</a>
      <nav aria-label="Supervisor">
        <a href="/supervisor">Sessions and papers</a>
        <a href="/supervisor/paper/new">New paper</a>
      </nav>
      <span className="sup-title">{title}</span>
    </header>
  );
}

const ago = (ms: number) => {
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h} h ${m % 60} min ago` : `${Math.floor(h / 24)} day${h < 48 ? '' : 's'} ago`;
};
const timeLeft = (ms: number | null) => (ms === null ? 'Not started' : ms === 0 ? 'None' : fmtDuration(ms));
const STATUS_LABEL: Record<RoomStatus, string> = { writing: 'Writing', idle: 'Idle', 'time-up': 'Time up', submitted: 'Submitted' };
const startLabel = (r: RoomSummary) => (r.startedAt === null ? 'Not started yet' : dt(r.startedAt));
/** In the room table only the time is shown for today; an earlier day shows its date too. */
const startTime = (r: RoomSummary) => {
  if (r.startedAt === null) return 'Not started';
  const d = new Date(r.startedAt);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
};

/** Live exam room. Only the one-line count is a live region; the table is read when the supervisor goes to it. */
function ExamRoom({ onChange }: { onChange: () => void }) {
  const room = useJson<RoomSummary[]>('/api/room', 3000);
  const rows = room.data ?? [];
  const live = rows.filter((r) => !r.submitted && !isStale(r));
  const older = rows.filter(isStale);
  const done = rows.filter((r) => r.submitted);
  const counts = room.data ? roomCounts(rows.filter((r) => !isStale(r))) + (older.length ? ` · ${older.length} older, not submitted` : '') : '';
  // the full sessions list below is refetched only when a session appears, goes, or is submitted
  const shape = rows.map((r) => `${r.id}:${r.submitted}`).join(',');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else onChange();
  }, [shape]); // onChange is a fresh function each render; only the shape matters
  return (
    <section aria-labelledby="room-h" className="room">
      <div className="section-head">
        <h2 id="room-h">Exam room (live)</h2>
        <p className="meta">Updates every 3 seconds while this page is open.</p>
      </div>
      <p role="status" aria-live="polite" className="room-counts">{counts}</p>
      {room.error && <p role="alert">Could not load the exam room.</p>}
      {room.stale && <p className="meta">Problem: could not reach the server. Showing the last figures; retrying.</p>}
      {room.data && live.length === 0 && <p>No session is in progress.</p>}
      {live.length > 0 && (
        <div className="table-scroll">
          <table className="table room-table">
            <thead>
              <tr>
                <th scope="col">Started</th><th scope="col">Paper</th><th scope="col">Status</th><th scope="col">On question</th>
                <th scope="col">Answered</th><th scope="col">Words</th><th scope="col">Time left</th><th scope="col">Last activity</th>
                <th scope="col">Last event</th><th scope="col">Not understood</th><th scope="col"><span className="sr-only">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {live.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{startTime(r)}<span className="meta room-id"> {r.id.slice(-6)}</span></td>
                  <td>{r.paperTitle}</td>
                  <td><span className={`badge badge-${r.status}`}>{STATUS_LABEL[r.status]}</span></td>
                  <td>{r.questions ? `${r.currentQuestion} of ${r.questions}` : '–'}</td>
                  <td>{r.questions ? `${r.answered} of ${r.toAnswer}` : '–'}</td>
                  <td>{r.words}</td>
                  <td className="num-cell">{timeLeft(r.timeLeftMs)}</td>
                  <td className="num-cell">{ago(r.lastActivityMs)}</td>
                  <td>{r.lastEvent?.text ?? '–'}</td>
                  <td>{r.unmatchedCommands}</td>
                  <td className="nowrap"><a href={`/supervisor/session/${r.id}`}>Open<span className="sr-only"> answer sheet for the session started {startLabel(r)}</span></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {older.length > 0 && (
        <details className="room-older">
          <summary>Older sessions, not submitted ({older.length})</summary>
          <p className="meta">No activity for over 6 hours, or never started and over an hour old.</p>
          <ul className="room-done">
            {older.map((r) => (
              <li key={r.id}>
                <a href={`/supervisor/session/${r.id}`}>{r.paperTitle}, {r.startedAt === null ? 'never started' : `started ${startLabel(r)}`}</a>
                <span className="meta"> · last activity {ago(r.lastActivityMs)} · {r.answered} of {r.toAnswer} answered · {r.words} words</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {done.length > 0 && (
        <>
          <h3>Submitted</h3>
          <ul className="room-done">
            {done.map((r) => (
              <li key={r.id}>
                <a href={`/supervisor/session/${r.id}`}>{r.paperTitle}, started {startLabel(r)}</a>
                <span className="meta"> · {r.answered} of {r.toAnswer} answered · {r.words} words</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function SupervisorHome() {
  const papers = useJson<Paper[]>('/api/papers');
  const sessions = useJson<SessionState[]>('/api/sessions');
  const byId = useMemo(() => new Map((papers.data ?? []).map((p) => [p.id, p])), [papers.data]);
  return (
    <>
      <SupHeader title="Supervisor" />
      <main id="main" className="page wide">
        <h1>Supervisor</h1>
        <p className="lede">Start a session on a paper, follow it live, and read, hear and export the answers afterwards. There is no login in this prototype.</p>

        <ExamRoom onChange={sessions.reload} />

        <section aria-labelledby="papers-h">
          <div className="section-head">
            <h2 id="papers-h">Papers</h2>
            <a className="btn" href="/supervisor/paper/new">New paper</a>
          </div>
          {papers.error && <p role="alert">Could not load papers.</p>}
          <table className="table">
            <thead><tr><th scope="col">Title</th><th scope="col">Language</th><th scope="col">Questions</th><th scope="col">Time</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {(papers.data ?? []).map((p) => (
                <tr key={p.id}>
                  <td>{p.title}</td>
                  <td>{langName(p.language)}</td>
                  <td>{p.questions.length}</td>
                  <td>{p.durationMin} min + {p.extraTimeMin} extra</td>
                  <td><a className="btn small" href={`/write?paper=${encodeURIComponent(p.id)}&new`}>Start a session<span className="sr-only"> on {p.title}</span></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section aria-labelledby="sessions-h">
          <h2 id="sessions-h">Sessions</h2>
          {sessions.data?.length === 0 && <p>No sessions yet.</p>}
          {sessions.error && <p role="alert">Could not load sessions.</p>}
          {!!sessions.data?.length && (
            <table className="table">
              <thead><tr><th scope="col">Started</th><th scope="col">Paper</th><th scope="col">Answered</th><th scope="col">Words</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Open</span></th></tr></thead>
              <tbody>
                {sessions.data.map((s) => {
                  const p = byId.get(s.paperId);
                  const answered = p ? unitsAnswered(p.questions, s.answers) : 0;
                  const words = p ? p.questions.reduce((n, q) => n + (s.answers[q.id] ? answerWords(s.answers[q.id]) : 0), 0) : 0;
                  return (
                    <tr key={s.id}>
                      <td>{dt(s.startedAt ?? s.createdAt)}</td>
                      <td>{p?.title ?? s.paperId}</td>
                      <td>{p ? `${answered} of ${units(p.questions).length}` : '–'}</td>
                      <td>{words}</td>
                      <td>{s.submitted ? 'Submitted' : 'In progress'}</td>
                      <td><a href={`/supervisor/session/${s.id}`}>Open answer sheet<span className="sr-only"> for session started {dt(s.startedAt ?? s.createdAt)}</span></a></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </main>
    </>
  );
}

const UPLOAD_ACCEPT = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

interface ImportNote {
  busy?: boolean;
  message?: string;
  warnings: string[];
  failed?: boolean;
}

/** How far down a textarea's content a character offset sits, measured with an off-screen copy of the box. */
function caretTop(ta: HTMLTextAreaElement, offset: number): number {
  const cs = getComputedStyle(ta);
  const div = document.createElement('div');
  for (const k of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'tabSize'] as const) div.style[k] = cs[k];
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', width: `${ta.clientWidth}px`, whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
  div.textContent = ta.value.slice(0, offset);
  const mark = document.createElement('span');
  mark.textContent = '\u200b';
  div.appendChild(mark);
  document.body.appendChild(div);
  const top = mark.offsetTop;
  div.remove();
  return top;
}

/** Plays a question exactly as the student will hear it, with the same voice when Sarvam is set up. */
function useListen(language: LanguageCode) {
  const tts = useRef<TtsProvider | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => tts.current?.stop(), []);
  const toggle = async (id: string, text: string) => {
    if (!tts.current) {
      const browser: TtsProvider = BrowserTts.available() ? new BrowserTts() : new SilentTts(0);
      const health = await fetch('/api/health').then((r) => r.json()).catch(() => ({}));
      tts.current = health?.sarvam ? new SarvamTts(browser) : browser;
    }
    tts.current.stop();
    if (playing === id) return setPlaying(null);
    setPlaying(id);
    // the same voice rule as the student's page: text in another script is read in the paper's language
    await tts.current.speak(text, /[^\u0000-\u024F\u2000-\u206F]/.test(text) ? language : 'en-IN', 1);
    setPlaying((p) => (p === id ? null : p));
  };
  return { playing, toggle };
}

export function NewPaper() {
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState<LanguageCode>('en-IN');
  const [duration, setDuration] = useState(60);
  const [extra, setExtra] = useState(20);
  const [block, setBlock] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [note, setNote] = useState<ImportNote | null>(null);
  const [maxMarks, setMaxMarks] = useState<number | undefined>();
  const [copied, setCopied] = useState('');
  const listen = useListen(language);
  const qBox = useRef<HTMLTextAreaElement | null>(null);
  const questions = useMemo(() => parseQuestions(block), [block]);
  const carets = useMemo(() => questionCarets(block), [block]);
  /** Edit: put the cursor at the end of that question's text in the box, scrolled into view. */
  const editQuestion = (i: number) => {
    const ta = qBox.current;
    const c = carets[i];
    if (!ta || !c) return;
    ta.scrollIntoView({ block: 'center' });
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(c.caret, c.caret);
    ta.scrollTop = Math.max(0, caretTop(ta, c.caret) - ta.clientHeight / 3);
  };
  const checks = useMemo(() => questions.map(questionWarnings), [questions]);
  const toCheck = checks.filter((c) => c.length).length;
  const overall = useMemo(() => paperWarnings(questions, maxMarks), [questions, maxMarks]);

  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (block.trim() && !window.confirm('Replace the questions already in the box with the ones from this file?')) return;
    setNote({ busy: true, message: `Reading ${file.name}…`, warnings: [] });
    try {
      const { extractPages } = await import('../import/extract');
      const r = importPaper(await extractPages(file));
      if (!r.text) return setNote({ failed: true, message: `No questions could be taken from ${file.name}.`, warnings: r.warnings });
      setBlock(r.text);
      if (r.title && !title.trim()) setTitle(r.title);
      if (r.durationMin) setDuration(r.durationMin);
      setMaxMarks(r.maxMarks);
      const n = parseQuestions(r.text).length;
      setNote({ message: `Found ${n} question${n === 1 ? '' : 's'} in ${file.name}. Check each one below against the paper before saving.`, warnings: r.warnings });
    } catch (err) {
      setNote({ failed: true, message: `Could not read ${file.name}.`, warnings: [err instanceof Error ? err.message : String(err)] });
    }
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(AI_PROMPT);
      setCopied('Prompt copied.');
    } catch {
      setCopied('Could not copy. Select the prompt text below and copy it.');
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || questions.length === 0) {
      setStatus('Add a title and at least one question.');
      return;
    }
    const id = `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'paper'}-${Date.now().toString(36)}`;
    const paper: Paper = { id, title: title.trim(), language, durationMin: duration, extraTimeMin: extra, questions };
    const r = await fetch('/api/papers', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(paper) });
    if (r.ok) window.location.href = '/supervisor';
    else setStatus('Could not save the paper.');
  };
  return (
    <>
      <SupHeader title="New paper" />
      <main id="main" className="page narrow">
        <h1>New paper</h1>

        <section className="import-box" aria-labelledby="imp-h">
          <h2 id="imp-h">Start from the question paper</h2>
          <label htmlFor="p-file">Upload the paper (PDF or Word .docx)</label>
          <input id="p-file" type="file" accept={UPLOAD_ACCEPT} aria-describedby="p-file-hint" onChange={onFile} disabled={note?.busy} />
          <p className="hint" id="p-file-hint">
            The file is read on this computer and is not sent anywhere. English papers with selectable text work best; scanned papers and
            Hindi papers need the AI assistant below or typing.
          </p>
          <div role="status" aria-live="polite" data-testid="import-status">
            {note?.message && <p className={note.failed ? 'import-failed' : undefined}>{note.message}</p>}
            {note && note.warnings.length > 0 && (
              <ul className="review-warn">
                {note.warnings.map((w, k) => <li key={k}>{w}</li>)}
              </ul>
            )}
          </div>

          <details className="ai-help">
            <summary>Or use an AI assistant (ChatGPT, Claude, Gemini)</summary>
            <p className="warn-box">
              <strong>Confidential papers:</strong> only give a paper to an outside AI service when your board allows it, for example a
              practice paper, or a paper whose exam has already begun. Before the exam, uploading it can count as a leak.
            </p>
            <ol>
              <li>Copy the prompt.</li>
              <li>Open the assistant, paste the prompt and attach the paper (PDF or a clear photo).</li>
              <li>Paste the assistant's reply into the questions box below and check every question.</li>
            </ol>
            <p>
              <button type="button" className="btn" onClick={copyPrompt}>Copy prompt</button>{' '}
              <span role="status">{copied}</span>
            </p>
            <details>
              <summary>Show the prompt</summary>
              <pre className="prompt-text">{AI_PROMPT}</pre>
            </details>
          </details>
        </section>

        <form className="form" onSubmit={save}>
          <label htmlFor="p-title">Title</label>
          <input id="p-title" value={title} onChange={(e) => setTitle(e.target.value)} required />

          <label htmlFor="p-lang">Answer language</label>
          <select id="p-lang" value={language} onChange={(e) => setLanguage(e.target.value as LanguageCode)}>
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.name} ({l.native}) · {l.tested ? 'tested' : 'available, not yet tested'}</option>
            ))}
          </select>

          <div className="row">
            <div>
              <label htmlFor="p-dur">Duration (minutes)</label>
              <input id="p-dur" type="number" min={1} max={600} value={duration} onChange={(e) => setDuration(Number(e.target.value))} />
            </div>
            <div>
              <label htmlFor="p-extra">Extra time (minutes)</label>
              <input id="p-extra" type="number" min={0} max={600} value={extra} onChange={(e) => setExtra(Number(e.target.value))} />
            </div>
          </div>

          <label htmlFor="p-q">Questions, one per line</label>
          <p className="hint" id="p-q-hint">
            Marks and word limit are optional at the end: <code>(5 marks, 120 words)</code>, <code>[3]</code> or <code>| 5 | 120</code>.
            Other question types are found from the text: start with <code>True or false:</code>, write each blank as <code>______</code>,
            and put multiple-choice options on the lines below the question as <code>A) …</code>, <code>B) …</code>.
            A line with only <code>OR</code> between two questions means the student answers one of them.
          </p>
          <textarea id="p-q" ref={qBox} aria-describedby="p-q-hint" rows={12} value={block} onChange={(e) => setBlock(e.target.value)} />

          {questions.length > 0 && (
            <section aria-labelledby="prev-h">
              <h2 id="prev-h">Preview: {questions.length} question{questions.length === 1 ? '' : 's'}{toCheck ? `, ${toCheck} to check` : ''}</h2>
              {overall.length > 0 && (
                <ul className="review-warn">
                  {overall.map((w, k) => <li key={k}>{w}</li>)}
                </ul>
              )}
              <ol className="preview">
                {questions.map((q, i) => {
                  const others = q.choiceGroup ? questions.filter((o) => o.choiceGroup === q.choiceGroup && o !== q).map((o) => o.number) : [];
                  return (
                    <li key={q.id}>
                      {q.label && <strong>{q.label}. </strong>}
                      {q.text}{' '}
                      <span className="meta">
                        · {KIND_NAME[kindOf(q)]} · {q.marks} mark{q.marks === 1 ? '' : 's'}{q.wordLimit ? ` · about ${q.wordLimit} words` : ''}
                        {others.length ? ` · either this or question ${others.join(' or ')}` : ''}
                      </span>
                      {q.options && <ol type="A" className="preview-options">{q.options.map((o, k) => <li key={k}>{o}</li>)}</ol>}
                      {checks[i].length > 0 && (
                        <ul className="review-warn" aria-label={`Check question ${q.number}`}>
                          {checks[i].map((w, k) => <li key={k}>{w}</li>)}
                        </ul>
                      )}
                      <span className="preview-actions">
                      <button type="button" className="btn small" aria-label={`Edit question ${q.number} in the questions box`} onClick={() => editQuestion(i)}>
                        Edit
                      </button>
                      <button
                        type="button"
                        className="btn small"
                        aria-label={`${listen.playing === q.id ? 'Stop' : 'Listen to'} question ${q.number} as the student hears it`}
                        onClick={() => listen.toggle(q.id, describeQuestion(questions, i))}
                      >
                        {listen.playing === q.id ? 'Stop' : 'Listen'}
                      </button>
                      </span>
                    </li>
                  );
                })}
              </ol>
            </section>
          )}
          {status && <p role="alert">{status}</p>}
          <button className="btn primary" type="submit">Save paper</button>
        </form>
      </main>
    </>
  );
}

/** Internal choice on the answer sheet: which alternative the examiner marks, in words (DECISIONS #47). */
function ChoiceLine({ q, questions, s }: { q: Paper['questions'][number]; questions: Paper['questions']; s: SessionState }) {
  const alts = alternativesOf(questions, q);
  const name = (o: Paper['questions'][number]) => `question ${o.label ?? o.number}`;
  const others = alts.map(name).join(' or ');
  const answeredOthers = alts.filter((o) => isAnswered(o, s.answers[o.id]));
  const pair = alts.length === 1;
  const status = choiceStatus(questions, s.answers, s.choices, q);
  const text: Record<string, string> = {
    chosen: 'Chosen by the student to be marked.',
    not_chosen: 'Not chosen by the student. Do not mark; the answer is kept for the record.',
    only_answered: `The only one of the ${pair ? 'two' : alts.length + 1} answered. Mark this one.`,
    other_answered: `Not attempted; ${answeredOthers.map(name).join(' and ')} ${answeredOthers.length > 1 ? 'were' : 'was'} answered instead.`,
    undecided: `${pair ? 'Both were' : 'More than one was'} answered and the student did not choose. The examiner decides which to mark.`,
    open: pair ? 'Neither was answered.' : 'None was answered.',
  };
  return (
    <p className="choice-line" data-testid={`choice-${q.id}`}>
      <span className="meta">Internal choice with {others}.</span> <strong>{text[status]}</strong>
    </p>
  );
}

function AudioTrail({ sessionId, pieceIds }: { sessionId: string; pieceIds: string[] }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [state, setState] = useState<'idle' | 'playing' | 'missing'>('idle');
  const ids = pieceIds.filter(Boolean);
  if (!ids.length) return <span className="meta">typed</span>;
  const play = async () => {
    ref.current?.pause();
    setState('playing');
    for (const id of ids) {
      const a = new Audio(`/api/sessions/${sessionId}/audio/${id}`);
      ref.current = a;
      const ok = await new Promise<boolean>((res) => {
        a.onended = () => res(true);
        a.onerror = () => res(false);
        a.play().catch(() => res(false));
      });
      if (!ok) {
        setState('missing');
        return;
      }
    }
    setState('idle');
  };
  return (
    <button className="btn small" onClick={() => void play()} aria-label={state === 'missing' ? 'Recording not available' : 'Play the recording behind this sentence'}>
      {state === 'playing' ? 'Playing…' : state === 'missing' ? 'No audio' : 'Play'}
    </button>
  );
}

/** The answer record line in the sheet header. Plain words, no colour-only meaning, printed. */
function AnswerRecord({ r }: { r: AuditResult }) {
  if (r.ok) {
    return (
      <p className="meta answer-record">
        <strong>Answer record:</strong> Record intact · {r.changes} change{r.changes === 1 ? '' : 's'} · verification code <span className="code">{r.code || 'none (no changes yet)'}</span>
        {r.changesAfterSubmit > 0 && <> · {r.changesAfterSubmit} change{r.changesAfterSubmit === 1 ? '' : 's'} recorded after submission</>}
      </p>
    );
  }
  return (
    <div className="meta answer-record">
      <p><strong>Answer record: {r.recorded ? 'not intact.' : 'none.'}</strong>{r.code && <> Verification code of the record as it stands: <span className="code">{r.code}</span>.</>}</p>
      <ul>
        {r.problems.map((x, i) => <li key={i}>{x}</li>)}
      </ul>
    </div>
  );
}

const KIND_NAME = { written: 'written', true_false: 'true or false', mcq: 'multiple choice', fill_blank: 'fill in the blank' } as const;

/** An objective answer on the sheet: the options with the chosen one marked in words, and the recording behind it. */
function ObjectiveAnswer({ q, s }: { q: Paper['questions'][number]; s: SessionState }) {
  const a = s.answers[q.id];
  const t = answerText(q, a);
  // the recording behind the answer as it stands (after any undo): kept with the answer; sessions saved before
  // that was kept fall back to the last accepted piece for this question
  const last = [...(s.pieceOrder ?? [])].reverse().find((pid) => s.pieces[pid]?.questionId === q.id);
  const behind = kindOf(q) === 'fill_blank' ? (a?.blankPieces ?? (last ? [last] : [])).filter(Boolean) : a?.pieceId ? [a.pieceId] : a?.blankPieces || !last ? [] : [last];
  const audio = behind.filter((pid) => (s.pieces[pid]?.durationMs ?? 0) > 0);
  return (
    <div className="objective-answer">
      {kindOf(q) === 'mcq' && (
        <ol className="options" type="A">
          {(q.options ?? []).map((o, k) => {
            const chosen = a?.choice === optionLetter(k);
            return (
              <li key={k} className={chosen ? 'chosen' : ''}>
                <span className="opt-letter" aria-hidden="true">{optionLetter(k)}</span> {o}
                {chosen && <strong className="chosen-tag"> · chosen</strong>}
              </li>
            );
          })}
        </ol>
      )}
      <p className="answer-line">
        <strong>Answer:</strong> {t ?? <span className="meta">Not answered.</span>}
        {t && <span className="no-print trail"> <AudioTrail sessionId={s.id} pieceIds={audio} /></span>}
      </p>
    </div>
  );
}

/**
 * Recordings for this question that never became text: recognition refused the clip, or it is still waiting to be
 * written down (for example when the paper was collected during an outage). The examiner can listen to them.
 */
function UnwrittenPieces({ q, s }: { q: Paper['questions'][number]; s: SessionState }) {
  const used = new Set(s.pieceOrder ?? []);
  const rows = Object.values(s.pieces).filter((x) => x.questionId === q.id && x.durationMs > 0 && !used.has(x.id) && (x.gaveUp || x.status !== 'done'));
  if (!rows.length) return null;
  return (
    <div className="unwritten">
      <p><strong>{rows.length === 1 ? 'A recording was' : `${rows.length} recordings were`} not written down</strong> <span className="meta">(listen to {rows.length === 1 ? 'it' : 'them'}):</span></p>
      <ul>
        {rows.map((x) => (
          <li key={x.id}>
            {x.gaveUp ? 'Speech recognition could not write this down; the student was asked to say it again' : 'Still waiting to be written down; the audio is saved'} · {Math.round(x.durationMs / 1000)} s · recorded {new Date(x.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
            <span className="no-print trail"> <AudioTrail sessionId={s.id} pieceIds={[x.id]} /></span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SessionSheet({ id }: { id: string }) {
  // live while the candidate writes: refreshed every 5 s until submitted (the typed review value is kept)
  const sess = useJson<SessionState>(`/api/sessions/${encodeURIComponent(id)}`, 5000, (d) => !d?.submitted);
  const paper = useJson<Paper>(sess.data ? `/api/papers/${encodeURIComponent(sess.data.paperId)}` : null);
  const [errs, setErrs] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Cancel removes the confirmation: focus goes back to the Delete button instead of falling to the page
  const delBtn = useRef<HTMLButtonElement | null>(null);
  const wasConfirming = useRef(false);
  useEffect(() => {
    if (!confirmDelete && wasConfirming.current) delBtn.current?.focus();
    wasConfirming.current = confirmDelete;
  }, [confirmDelete]);

  const savedErrs = sess.data?.review?.uncorrectedErrors;
  useEffect(() => {
    if (savedErrs !== undefined) setErrs(String(savedErrs));
  }, [savedErrs]);

  if (sess.error) return (<><SupHeader title="Answer sheet" /><main id="main" className="page narrow"><h1>Session not found</h1><p><a href="/supervisor">Back to sessions</a></p></main></>);
  if (sess.data && paper.error)
    return (<><SupHeader title="Answer sheet" /><main id="main" className="page narrow"><h1>This session's paper could not be read</h1><p role="alert">The paper “{sess.data.paperId}” is missing or its file is damaged, so the answers cannot be shown against their questions. The session itself is kept. Download it below to read the answers.</p><p><button className="btn" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(sess.data, null, 2)], { type: 'application/json' })); a.download = `swarlekh-${sess.data!.id}.json`; a.click(); }}>Download the session (JSON)</button> <a href="/supervisor">Back to sessions</a></p></main></>);
  if (!sess.data || !paper.data) return <main id="main" className="page narrow" aria-busy="true"><p>Loading…</p></main>;
  const s = sess.data;
  const p = paper.data;
  const m = summarise(p, s);
  const record = verifyAudit(p, s);

  const saveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = errs === '' ? undefined : Number(errs);
    const r = await fetch(`/api/sessions/${s.id}/review`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ uncorrectedErrors: n }) });
    setMsg(r.ok ? 'Saved.' : 'Could not save.');
    sess.reload();
  };
  const download = (name: string, body: string, type: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type }));
    a.download = name;
    a.click();
  };
  const del = async () => {
    const r = await fetch(`/api/sessions/${s.id}`, { method: 'DELETE' });
    if (r.ok) {
      forgetLocal(s.id);
      await deleteSessionAudio(s.id);
      window.location.href = '/supervisor';
    } else setMsg('Could not delete.');
  };

  return (
    <>
      <SupHeader title="Answer sheet" />
      <main id="main" className="page wide sheet-page">
        <div className="print-head">
          <p className="eyebrow">Answer sheet · {s.submitted ? 'Submitted' : 'In progress'}</p>
          <h1>{p.title}</h1>
          <p className="meta">Session {s.id} · started {dt(s.startedAt ?? s.createdAt)} · {langName(s.language ?? p.language)} · written by dictation with Swarlekh. No text was generated or reworded by the tool.</p>
          <AnswerRecord r={record} />
        </div>

        <div className="no-print actions">
          <button className="btn" onClick={() => window.print()}>Print or save as PDF</button>
          <button className="btn" onClick={() => download(`swarlekh-${s.id}-benchmark.csv`, summaryCsv(p, s), 'text/csv')}>Download benchmark (CSV)</button>
          <button className="btn" onClick={() => download(`swarlekh-${s.id}.json`, JSON.stringify({ paper: p, session: s, summary: m, answerRecord: record }, null, 2), 'application/json')}>Download full log (JSON)</button>
        </div>

        <section aria-labelledby="sum-h" className="summary">
          <h2 id="sum-h">Session log</h2>
          <dl className="stats-grid">
            <div><dt>Time taken</dt><dd>{fmtDuration(m.totalMs)}</dd></div>
            <div><dt>Dictating</dt><dd>{fmtDuration(m.dictatingMs)}</dd></div>
            <div><dt>Reviewing and editing</dt><dd>{fmtDuration(m.reviewingEditingMs)} ({Math.round(m.editingShare * 100)}%)</dd></div>
            <div><dt>Words</dt><dd>{m.words}</dd></div>
            <div><dt>Words per minute</dt><dd>{m.wordsPerMinute ?? '– (under a minute)'}</dd></div>
            <div><dt>Corrections</dt><dd>{m.corrections}</dd></div>
            <div><dt>Commands not understood</dt><dd>{m.unmatchedCommands}</dd></div>
            <div><dt>Questions answered</dt><dd>{m.questionsAnswered} of {m.questions}</dd></div>
            <div><dt>Feedback time (median / 95th)</dt><dd>{m.feedbackMedianMs === null ? '–' : `${m.feedbackMedianMs} / ${m.feedbackP95Ms} ms`}</dd></div>
            <div><dt>Uncorrected errors</dt><dd>{m.uncorrectedErrors ?? 'not yet reviewed'}</dd></div>
          </dl>
          <form className="no-print inline-form" onSubmit={saveReview}>
            <label htmlFor="unc">Uncorrected errors, counted by reading the sheet</label>
            <input id="unc" type="number" min={0} value={errs} onChange={(e) => setErrs(e.target.value)} />
            <button className="btn small" type="submit">Save</button>
            {msg && <span role="status">{msg}</span>}
          </form>
        </section>

        {p.questions.map((q) => {
          const a = s.answers[q.id];
          const words = a ? answerWords(a) : 0;
          return (
            <section key={q.id} className={`answer-block${choiceStatus(p.questions, s.answers, s.choices, q) === 'not_chosen' ? ' not-chosen' : ''}`} aria-labelledby={`h-${q.id}`}>
              <h2 id={`h-${q.id}`}>Question {q.label ?? q.number} <span className="meta">{q.label && q.label !== String(q.number) ? `· said as question ${q.number} ` : ''}· {q.marks} mark{q.marks === 1 ? '' : 's'}{isObjective(q) ? ` · ${KIND_NAME[kindOf(q)]}` : `${q.wordLimit ? ` · limit about ${q.wordLimit} words` : ''} · ${words} words written`}</span></h2>
              {q.choiceGroup && <ChoiceLine q={q} questions={p.questions} s={s} />}
              <p className="question-text">{q.text}</p>
              <UnwrittenPieces q={q} s={s} />
              {isObjective(q) ? (
                <ObjectiveAnswer q={q} s={s} />
              ) : !a?.sentences.length ? (
                <p className="meta">Not answered.</p>
              ) : (
                <ol className="sentences">
                  {a.sentences.map((sn, i) => (
                    <li key={sn.id} className={`${sn.paragraphBreak ? 'para' : ''} ${sn.point ? 'point' : ''}`}>
                      <span className="num" aria-hidden="true">{i + 1}</span>
                      <span className="text">{sentenceText(sn)}</span>
                      <span className="no-print trail"><AudioTrail sessionId={s.id} pieceIds={[...new Set(sn.parts.map((x) => x.pieceId ?? ''))].filter((pid) => (s.pieces[pid]?.durationMs ?? 0) > 0)} /></span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          );
        })}

        <section className="no-print danger" aria-labelledby="del-h">
          <h2 id="del-h">Delete this session</h2>
          <p>Removes the answers, the log and every audio recording for this session from the server and this browser. This cannot be undone.</p>
          {!confirmDelete ? (
            <button ref={delBtn} className="btn danger-btn" onClick={() => setConfirmDelete(true)}>Delete this session and its audio</button>
          ) : (
            <div role="alertdialog" aria-labelledby="del-confirm" className="confirm">
              <p id="del-confirm"><strong>Delete permanently?</strong></p>
              <button className="btn danger-btn" onClick={() => void del()} autoFocus>Yes, delete</button>
              <button className="btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
