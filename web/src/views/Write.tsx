import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';
import type { Engine, UiState } from '../engine/engine';
import { formatTimeLeft } from '../engine/engine';
import { bootEngine, bootDemo, type Health } from '../engine/boot';
import type { DemoDriver } from '../demo/demo';
import { sentenceText, answerWords } from '../../../shared/document';
import { isObjective, kindOf, optionLetter, answerText, blankCount } from '../../../shared/objective';
import { KEYS } from '../config/keys';
import { LANGUAGES, type LanguageCode } from '../../../shared/types';
import { getBrowserKey } from '../speech/browser-key';
import { alternativesOf, choiceNote, choiceStatus } from '../../../shared/choice';

const STATE_LABEL: Record<UiState, string> = {
  idle: 'Idle',
  listening: 'Listening',
  command: 'Command',
  speaking: 'Speaking',
};
const STATE_ICON: Record<UiState, string> = { idle: '○', listening: '●', command: '◆', speaking: '▶' };

/** Fields that need the keys for typing. A checkbox is not one: Space there must start dictation, not untick it. */
const TYPED_INPUT = new Set(['', 'text', 'search', 'email', 'number', 'password', 'tel', 'url']);
function isTextField(el: EventTarget | null) {
  const e = el as HTMLElement | null;
  if (!e) return false;
  if (e.tagName === 'INPUT') return TYPED_INPUT.has(((e as HTMLInputElement).getAttribute('type') ?? '').toLowerCase());
  return e.tagName === 'TEXTAREA' || e.tagName === 'SELECT' || e.isContentEditable;
}

type Ctx = { engine: Engine; health: Health; restored: boolean; driver?: DemoDriver };

export function useEngine(opts: Parameters<typeof bootEngine>[0] & { demo?: { silent: boolean; brisk?: boolean } }) {
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, force] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    let off: (() => void) | undefined;
    const boot: Promise<Ctx> = opts.demo ? bootDemo(opts.demo) : bootEngine(opts);
    boot
      .then((c) => {
        setCtx(c);
        if (!opts.demo) {
          const u = new URL(window.location.href);
          u.searchParams.delete('new');
          u.searchParams.set('session', c.engine.session.id);
          window.history.replaceState(null, '', u);
        } else if (c.driver) {
          c.driver.onChange = force;
        }
        off = c.engine.subscribe(force);
        (window as unknown as { swarlekh: Engine }).swarlekh = c.engine; // for tests and the demo harness
      })
      .catch((e) => setError(String(e)));
    return () => {
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { ctx, error };
}

function useShortcuts(engine: Engine | undefined, driver?: DemoDriver) {
  useEffect(() => {
    if (!engine) return;
    const down = (e: KeyboardEvent) => {
      if (e.code === KEYS.stopSpeech.code) {
        engine.stopSpeech();
        driver?.stop();
        return;
      }
      if (driver) return; // the demo drives itself
      if (isTextField(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === KEYS.toggleListening.code) {
        e.preventDefault();
        if (e.repeat) return;
        if (!engine.started) void engine.begin();
        else if (engine.holdToTalk) void engine.holdDown();
        else void engine.toggleListening();
      } else if (e.code === KEYS.holdCommand.code) {
        e.preventDefault();
        if (!e.repeat) void engine.commandDown();
      } else if (e.code === KEYS.scratch.code) {
        if (!e.repeat) void engine.execute({ type: 'scratch' }, 'X key');
      } else if (e.code === KEYS.help.code || e.key === KEYS.help.alt) {
        e.preventDefault();
        if (!e.repeat) void engine.help();
      } else if (e.code === KEYS.prevQuestion.code || e.code === KEYS.nextQuestion.code) {
        // ← and →: previous and next question. Not before Begin, and not while Space or C is held (that speech
        // belongs to the question it was started on). At the first or last question, Swarlekh says so.
        e.preventDefault();
        if (e.repeat || !engine.started || engine.holding || engine.inCommand) return;
        const next = e.code === KEYS.nextQuestion.code;
        void engine.execute({ type: next ? 'next_question' : 'prev_question' }, next ? 'Right arrow key' : 'Left arrow key');
      } else if (e.code === KEYS.faster.code || e.code === KEYS.faster.alt) {
        e.preventDefault();
        if (!e.repeat) void engine.changeRate(1, 'Faster key');
      } else if (e.code === KEYS.slower.code || e.code === KEYS.slower.alt) {
        e.preventDefault();
        if (!e.repeat) void engine.changeRate(-1, 'Slower key');
      }
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === KEYS.holdCommand.code) void engine.commandUp();
      if (e.code === KEYS.toggleListening.code) void engine.holdUp();
      if (e.code === KEYS.toggleListening.code && !isTextField(e.target)) e.preventDefault();
    };
    const blur = () => {
      // releasing focus mid-hold must not leave the mic open
      void engine.commandUp();
      void engine.holdUp();
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', blur);
    };
  }, [engine, driver]);
}

const HOW_TO_ANSWER = {
  written: '',
  true_false: 'Press Space and say true or false.',
  mcq: 'Press Space and say the option, for example option A.',
  fill_blank: 'Press Space and say the words for the blank.',
} as const;

/**
 * Options as buttons, for anyone typing or using a pointer. Voice is the main way; both go through the same rules.
 * While listening they are marked unavailable (aria-disabled) rather than disabled, so a focused option keeps focus.
 */
function ObjectiveChoices({ engine }: { engine: Engine }) {
  const q = engine.question;
  const a = engine.answer;
  const busy = engine.listening || !engine.started || engine.session.submitted;
  if (kindOf(q) === 'true_false') {
    return (
      <div className="choices" role="group" aria-label="Your answer">
        {(['true', 'false'] as const).map((v) => (
          <button key={v} className="btn choice" aria-pressed={a.choice === v} aria-disabled={busy} onClick={() => !busy && void engine.choose(v)}>
            {v === 'true' ? 'True' : 'False'}{a.choice === v && <span className="chosen-tag"> · chosen</span>}
          </button>
        ))}
      </div>
    );
  }
  if (kindOf(q) === 'mcq') {
    return (
      <div className="choices options-list" role="group" aria-label="Options">
        {(q.options ?? []).map((o, k) => {
          const letter = optionLetter(k);
          return (
            <button key={k} className="btn choice" aria-pressed={a.choice === letter} aria-disabled={busy} onClick={() => !busy && void engine.choose(letter)}>
              <span className="opt-letter">{letter}</span> {o}{a.choice === letter && <span className="chosen-tag"> · chosen</span>}
            </button>
          );
        })}
      </div>
    );
  }
  const n = blankCount(q);
  return <p className="meta">{n} blank{n === 1 ? '' : 's'}. Say the words; with several blanks, hold C and say “blank 2” to fill another one.</p>;
}

/**
 * When the focused control disappears (an option button when the question changes, Undo once it is used), focus
 * would fall to the page and a screen-reader user would lose their place. It moves at once, in the same render, to
 * the chip that says what happened (Undo) or to the question (anything else). Never when focus is already elsewhere.
 */
function useKeepFocus(chip: React.RefObject<HTMLDivElement | null>, card: React.RefObject<HTMLElement | null>) {
  const last = useRef<HTMLElement | null>(null);
  const inChip = useRef(false);
  useEffect(() => {
    const f = (e: FocusEvent) => {
      last.current = e.target as HTMLElement;
      inChip.current = Boolean(last.current?.closest?.('.chip'));
    };
    document.addEventListener('focusin', f);
    return () => document.removeEventListener('focusin', f);
  }, []);
  useLayoutEffect(() => {
    const lost = last.current;
    if (!lost || lost.isConnected) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    last.current = null;
    (inChip.current && chip.current ? chip.current : card.current)?.focus();
  });
}

function Key({ k }: { k: string }) {
  return <kbd className="keycap">{k}</kbd>;
}

export function WriteView({ demo = false }: { demo?: boolean }) {
  const params = new URLSearchParams(window.location.search);
  const { ctx, error } = useEngine({
    mock: params.has('mock'),
    sessionId: params.get('session') ?? undefined,
    fresh: params.has('new'),
    demo: demo ? { silent: params.has('silent'), brisk: params.has('brisk') } : undefined, // ?brisk: shorter pauses between demo steps
  });
  const engine = ctx?.engine;
  const driver = ctx?.driver;
  useShortcuts(engine, driver);
  const [demoStarted, setDemoStarted] = useState(false);
  const dictRef = useRef<HTMLInputElement>(null);
  const cmdRef = useRef<HTMLInputElement>(null);
  const chipRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  useCaptionScrollPadding(Boolean(engine));
  useKeepFocus(chipRef, cardRef);

  if (error) return <main className="page narrow" id="main"><h1>Could not start</h1><p>{error}</p></main>;
  if (!engine || !ctx) return <main className="page narrow" id="main" aria-busy="true"><p className="lede">Loading the paper…</p></main>;

  const q = engine.question;
  const a = engine.answer;
  const st = engine.state;
  const left = engine.timeLeftMs;
  const low = left !== null && left < 5 * 60000;
  const words = answerWords(a);
  const lastCaption = engine.captions[engine.captions.length - 1];

  return (
    <div className="write" data-state={st}>
      <header className="topbar">
        <a href="/" className="brand">Swarlekh</a>
        <span className="paper-title">{engine.paper.title}</span>
        <span className={`timer ${low ? 'low' : ''}`} aria-label={`Time left: ${formatTimeLeft(left)}`}>
          {left === null ? '--:--' : `${String(Math.floor(left / 60000)).padStart(2, '0')}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`}
          {low && <span className="tag">Low time</span>}
        </span>
        <span className={`pill pill-${st} ${engine.session.submitted ? 'pill-done' : ''}`} role="status" aria-live="polite">
          <span aria-hidden="true" className="pill-icon">{engine.session.submitted ? '✓' : STATE_ICON[st]}</span> {engine.session.submitted && st === 'idle' ? 'Submitted' : STATE_LABEL[st]}
        </span>
      </header>

      {driver && (
        <section className="demo-banner" aria-label="Demo">
          <div className="demo-head">
            <p className="eyebrow">Demo · scripted, no microphone, nothing saved{driver.view.step ? ` · step ${driver.view.step} of ${driver.view.total}` : ''}</p>
            {!demoStarted ? (
              <button className="btn primary" onClick={() => { setDemoStarted(true); void driver.run(); }}>Play the demo</button>
            ) : driver.view.done ? (
              <a className="btn" href="/" ref={(el) => { if (el && (!document.activeElement || document.activeElement === document.body)) el.focus(); }}>Back to the main screen</a>
            ) : (
              <button className="btn" onClick={() => driver.stop()}>Stop demo <Key k="Esc" /></button>
            )}
          </div>
          <p className="demo-narration" data-testid="narration">{driver.view.narration || 'Press Play to watch a scripted session. Everything Swarlekh says appears as captions at the bottom.'}</p>
          {driver.view.student && <p className="demo-student" data-testid="student"><span className="who">Student says</span> {driver.view.student}</p>}
          {driver.view.done && <p className="demo-done" role="status">Demo finished.</p>}
        </section>
      )}

      {!driver && ctx.health.shared && !getBrowserKey() && engine.recognition === 'sarvam' && (
        <div className="notice" role="note">
          <p>Speech is using <strong>the creator’s Sarvam key</strong> for this demo. <a href="/settings">See credits left or use your own key</a>.</p>
        </div>
      )}

      {!driver && (!ctx.health.sarvam || engine.micError) && (
        <div className="notice" role="note">
          {!ctx.health.sarvam && engine.recognition === 'browser' && <p><strong>Speech key not set.</strong> Using this browser's own speech recognition instead (no audio is kept). If it does not work, type below. <a href="/settings">Add your Sarvam key</a> for full voice input.</p>}
          {!ctx.health.sarvam && engine.recognition === 'typed' && <p><strong>Speech key not set.</strong> Voice input needs a Sarvam key on the server, and this browser's speech recognition is not available. Type your answer below. Read-back uses the browser voice. <a href="/settings">Add your Sarvam key</a>.</p>}
          {engine.micError && <p><strong>Microphone {engine.micError === 'denied' ? 'access denied' : 'not found'}.</strong> Type your answer below.</p>}
        </div>
      )}

      <main id="main" className="write-main">
        <h1 className="sr-only">{driver ? 'Swarlekh demo' : 'Swarlekh: answer sheet'}</h1>
        <section className="question-card" aria-labelledby="qhead" tabIndex={-1} ref={cardRef}>
          <p className="eyebrow" id="qhead">
            Question {q.number} of {engine.paper.questions.length}{q.label ? ` (paper: ${q.label})` : ''} · {q.marks} marks{q.wordLimit ? ` · about ${q.wordLimit} words` : ''}
          </p>
          <p className="question-text">{q.text}</p>
          {isObjective(q) && <ObjectiveChoices engine={engine} />}
          {q.choiceGroup && <ChoiceBox engine={engine} />}
        </section>

        <section className="sheet" aria-label="Answer">
          {isObjective(q) ? (
            <div className="objective-status">
              <p className="obj-answer" data-testid="objective-answer">
                {answerText(q, a) ? <><span className="meta">Your answer</span> {answerText(q, a)}</> : <span className="empty">{engine.started ? HOW_TO_ANSWER[kindOf(q)] : 'Press Space to begin. The question will be read aloud.'}</span>}
              </p>
              {engine.pending.length > 0 && <p className="live" aria-hidden="true">Transcribing…</p>}
              {st === 'listening' && <p className="live listening" aria-hidden="true">● Listening…</p>}
            </div>
          ) : (<>
          {a.sentences.length === 0 && engine.pending.length === 0 && (
            <p className="empty">{engine.started ? 'Press Space and start speaking. The answer appears here.' : 'Press Space to begin. The question will be read aloud.'}</p>
          )}
          <ol className="sentences">
            {a.sentences.map((s, i) => (
              <li key={s.id} className={`${s.paragraphBreak ? 'para' : ''} ${s.point ? 'point' : ''} ${engine.highlight.includes(s.id) ? 'hl' : ''}`} data-n={i + 1}>
                <span className="num" aria-hidden="true">{i + 1}</span>
                <span className="text">{sentenceText(s)}</span>
              </li>
            ))}
            {engine.pending.map((p) => (
              <li key={p.id} className="live" aria-hidden="true">
                <span className="num">…</span>
                <span className="text">{p.status === 'failed' ? 'Saved. Waiting for connection…' : 'Transcribing…'}</span>
              </li>
            ))}
            {st === 'listening' && (
              <li className="live listening" aria-hidden="true">
                <span className="num">●</span>
                <span className="text">Listening…</span>
              </li>
            )}
          </ol>
          </>)}
        </section>
      </main>

      <aside className="rail" aria-label="Controls">
        <div className="stats">
          {isObjective(q) ? (
            <div><span className="stat-n">{answerText(q, a) ? '✓' : '–'}</span> {answerText(q, a) ? 'answered' : 'not answered'}</div>
          ) : (<>
            <div><span className="stat-n">{words}</span> words{q.wordLimit ? ` of about ${q.wordLimit}` : ''}</div>
            <div><span className="stat-n">{a.sentences.length}</span> sentences</div>
          </>)}
        </div>

        {engine.lastCommand && (
          <div className="chip" aria-label="Last command" tabIndex={-1} ref={chipRef}>
            <p className="chip-heard">Heard: “{engine.lastCommand.heard}”</p>
            <p className="chip-said">{engine.lastCommand.said}</p>
            {engine.lastCommand.undoable && (
              <button className="btn small" onClick={() => void engine.undoLast()}>Undo</button>
            )}
          </div>
        )}

        <div className="controls">
          {!engine.started ? (
            <button className="btn primary" onClick={() => void engine.begin()}>
              Begin <Key k={KEYS.toggleListening.label} />
            </button>
          ) : (
            engine.holdToTalk ? (
            <button
              className="btn primary"
              aria-pressed={engine.holding}
              onPointerDown={() => void engine.holdDown()}
              onPointerUp={() => void engine.holdUp()}
              onPointerLeave={() => engine.holding && void engine.holdUp()}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) void engine.holdDown(); }}
              onKeyUp={(e) => { if (e.key === 'Enter') void engine.holdUp(); }}
            >
              {engine.holding ? 'Recording… let go to stop' : 'Hold to talk'} <Key k={KEYS.toggleListening.label} />
            </button>
            ) : (
            <button className="btn primary" aria-pressed={engine.listening} onClick={() => void engine.toggleListening()}>
              {engine.listening ? 'Stop listening' : 'Start listening'} <Key k={KEYS.toggleListening.label} />
            </button>
            )
          )}
          <button
            className="btn"
            aria-pressed={engine.inCommand}
            onPointerDown={() => void engine.commandDown()}
            onPointerUp={() => void engine.commandUp()}
            onPointerLeave={() => engine.inCommand && void engine.commandUp()}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.repeat) void engine.commandDown(); }}
            onKeyUp={(e) => { if (e.key === 'Enter') void engine.commandUp(); }}
          >
            Hold to say a command <Key k={KEYS.holdCommand.label} />
          </button>
          <button className="btn" onClick={() => void engine.execute({ type: 'prev_question' }, 'Previous question button')} disabled={!engine.started} aria-label="Previous question, left arrow key">
            Previous question <Key k={KEYS.prevQuestion.label} />
          </button>
          <button className="btn" onClick={() => void engine.execute({ type: 'next_question' }, 'Next question button')} disabled={!engine.started} aria-label="Next question, right arrow key">
            Next question <Key k={KEYS.nextQuestion.label} />
          </button>
          <button className="btn" onClick={() => void engine.execute({ type: 'scratch' }, 'Scratch button')}>
            Scratch that <Key k={KEYS.scratch.label} />
          </button>
          <button className="btn" onClick={() => engine.stopSpeech()}>
            Stop speech <Key k={KEYS.stopSpeech.label} />
          </button>
          <button className="btn" onClick={() => void engine.help()}>
            Help <Key k={KEYS.help.label} />
          </button>
          <div className="speed" role="group" aria-label={`Reading speed, now ${engine.rate} times`}>
            <button className="btn" onClick={() => void engine.changeRate(-1, 'Slower button')} aria-label="Read slower, minus key">
              Slower <Key k={KEYS.slower.label} />
            </button>
            <span className="speed-value" aria-hidden="true">{engine.rate}×</span>
            <button className="btn" onClick={() => void engine.changeRate(1, 'Faster button')} aria-label="Read faster, equals key">
              Faster <Key k={KEYS.faster.label} />
            </button>
          </div>
        </div>

        {!driver && (
          <div className="write-lang">
            <label htmlFor="ans-lang">Answer language</label>
            <select id="ans-lang" value={engine.language} disabled={engine.listening} onChange={(e) => engine.setLanguage(e.target.value as LanguageCode)}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.name} ({l.native}){l.tested ? ' · tested' : ' · available, not yet tested'}</option>
              ))}
            </select>
            {engine.canHoldToTalk && (
              <label className="check">
                <input type="checkbox" checked={Boolean(engine.session.holdToTalk)} disabled={engine.listening} onChange={(e) => engine.setHoldToTalk(e.target.checked)} />
                Hold Space to talk (for noisy rooms)
              </label>
            )}
            {engine.language === 'hi-IN' && <p className="hint">Commands work in Hindi or English. Spell works in English answers only for now.</p>}
            {engine.language !== 'en-IN' && engine.language !== 'hi-IN' && <p className="hint">Commands are recognised in English. Replace works in English and Hindi answers only, and spell in English answers only, for now.</p>}
          </div>
        )}

        <details className="typed" open={engine.recognition === 'typed'}>
          <summary>Type instead</summary>
          <form onSubmit={(e) => { e.preventDefault(); const v = dictRef.current!.value; if (v.trim()) { void engine.dictateText(v); dictRef.current!.value = ''; } }}>
            <label htmlFor="typed-dictation">Add to answer</label>
            <input id="typed-dictation" ref={dictRef} autoComplete="off" disabled={engine.session.submitted} />
          </form>
          <form onSubmit={(e) => { e.preventDefault(); const v = cmdRef.current!.value; if (v.trim()) { void engine.runCommandText(v); cmdRef.current!.value = ''; } }}>
            <label htmlFor="typed-command">Command</label>
            <input id="typed-command" ref={cmdRef} autoComplete="off" placeholder="e.g. read sentence 2" />
          </form>
        </details>
      </aside>

      <footer className="captions" aria-label="Captions" tabIndex={0}>
        <span className="cap-label">Swarlekh said</span>
        {/* The tool speaks for itself, so captions are not a live region (avoids double speech with a screen reader). */}
        <p className={`cap-text ${lastCaption?.kind === 'error' ? 'err' : ''}`} data-testid="caption">{lastCaption?.text ?? '—'}</p>
      </footer>
    </div>
  );
}

/**
 * The caption bar is sticky at the bottom. Keep the page's scroll padding equal to its height, so a control
 * reached with Tab is scrolled into view above the bar, not behind it (WCAG 2.4.11, matters at high zoom).
 */
function useCaptionScrollPadding(ready: boolean) {
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.captions');
    if (!bar || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    const set = () => (root.style.scrollPaddingBottom = `${bar.offsetHeight + 8}px`);
    const ro = new ResizeObserver(set);
    ro.observe(bar);
    set();
    return () => {
      ro.disconnect();
      root.style.scrollPaddingBottom = '';
    };
  }, [ready]);
}

/** Internal choice: "Either this or question 6", where the student stands, and a button to choose this one. */
function ChoiceBox({ engine }: { engine: Engine }) {
  const qs = engine.paper.questions;
  const i = engine.session.currentQuestion;
  const q = qs[i];
  const others = alternativesOf(qs, q).map((o) => o.number);
  const note = choiceNote(qs, engine.session.answers, engine.session.choices, q);
  const chosen = choiceStatus(qs, engine.session.answers, engine.session.choices, q) === 'chosen';
  const text = useRef<HTMLParagraphElement>(null);
  // the button disappears once chosen: focus moves to the text that now says so, instead of falling to the page
  const choose = async () => {
    await engine.chooseAlternative(i, 'button');
    text.current?.focus();
  };
  return (
    <div className="choice-box" data-testid="choice-box">
      <p ref={text} tabIndex={-1}>
        <strong>Either this or question {others.join(' or ')}.</strong> Only one is marked.{note ? ` ${note}` : ''}
      </p>
      {!chosen && !engine.session.submitted && (
        <button type="button" className="btn small" onClick={() => void choose()}>
          Mark this question, not question {others.join(' or ')}
        </button>
      )}
    </div>
  );
}
