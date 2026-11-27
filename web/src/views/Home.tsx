// Main screen for judges and supervisors. Copy uses only the facts in the brief and our own measurements.
import { KEYS } from '../config/keys';

const REPO = 'https://github.com/NISHKARSH-GUP/swarlekh';

export function Home() {
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="home-nav">
        <a href="/" className="brand">Swarlekh</a>
        <nav aria-label="Main">
          <a href="/demo">Demo</a>
          <a href="/write?new">Try it</a>
          <a href="/supervisor">Supervisor</a>
          <a href={REPO}>Source</a>
        </nav>
      </header>

      <main id="main" className="home">
        <section className="hero" aria-labelledby="hero-h">
          <p className="eyebrow">For blind and low-vision students</p>
          <h1 id="hero-h" className="display">Write exam answers by voice, without looking at the screen.</h1>
          <p className="lede">
            Swarlekh reads each question aloud, takes the answer by dictation, and lets the student review and correct it entirely by voice.
            It never writes, rewords or improves the answer.
          </p>
          <div className="cta">
            <a className="btn primary big" href="/demo">Watch the demo</a>
            <a className="btn big" href="/write?new">Try it with your voice</a>
          </div>
          <p className="meta">The demo needs no microphone and no key. It plays a scripted session, captions included.</p>
        </section>

        <section className="band" aria-labelledby="how-h">
          <h2 id="how-h">How it works</h2>
          <ol className="steps">
            <li>
              <h3>Speak</h3>
              <p>Press <kbd className="keycap">{KEYS.toggleListening.label}</kbd> and answer. Each natural pause saves a piece of audio first, then transcribes it into numbered sentences.</p>
            </li>
            <li>
              <h3>Listen back</h3>
              <p>Hold <kbd className="keycap">{KEYS.holdCommand.label}</kbd> and say “read sentence 3” or “read my answer”. Every change is spoken back, so the screen is never needed.</p>
            </li>
            <li>
              <h3>Correct</h3>
              <p>“Scratch that”, “delete sentence 2”, “replace son with sun”, “undo”. Fixed commands only. Undo always works.</p>
            </li>
          </ol>
        </section>

        <section className="band two" aria-labelledby="who-h">
          <div>
            <h2 id="who-h">Who it is for</h2>
            <p>
              Students who cannot write by hand depend on human scribes. They often have to find one themselves, and scribes are scarce,
              especially in regional languages.
            </p>
            <p>
              Supervisors and examiners get a live view of every sentence, the recording behind it, and a log of how the answer was written.
            </p>
          </div>
          <div>
            <h2>Why editing is the hard part</h2>
            <p>
              A 2013 study of blind users (Azenkot &amp; Lee, ASSETS) found speech input about five times faster than an on-screen keyboard,
              but about 80% of the time went on editing recognition errors. Eyes-free editing is the part Swarlekh is built around.
            </p>
          </div>
        </section>

        <section className="band" aria-labelledby="safe-h">
          <h2 id="safe-h">Built to be exam-safe</h2>
          <ul className="facts">
            <li><strong>No language model in the answer path.</strong> Text is recorded, read back, and changed only by fixed commands.</li>
            <li><strong>Audio is saved before it is transcribed.</strong> A dropped connection or a refresh loses nothing; work resumes where it stopped.</li>
            <li><strong>Every sentence keeps its recording.</strong> A supervisor can play the audio behind any line of the answer sheet.</li>
            <li><strong>Self-hostable.</strong> One <code>docker compose up</code> runs everything; speech goes through your own server and key.</li>
          </ul>
        </section>

        <section className="band" aria-labelledby="measured-h">
          <h2 id="measured-h">Measured, not claimed</h2>
          <p className="meta">Our own test set: one speaker, 78 recorded clips (53 commands, 15 English and 10 Hindi dictation sentences). <a href={`${REPO}/blob/main/docs/GOLDEN_REPORT.md`}>Full report</a>.</p>
          <dl className="stats-grid">
            <div><dt>Commands understood</dt><dd>52 of 53</dd></div>
            <div><dt>Wrong destructive actions</dt><dd>0</dd></div>
            <div><dt>Recognition time, 95th percentile</dt><dd>417 ms</dd></div>
          </dl>
        </section>

        <section className="band" aria-labelledby="limits-h">
          <h2 id="limits-h">Honest limits</h2>
          <ul className="facts">
            <li>Voice input needs a Sarvam API key and an internet connection. Without one, answers can be typed and read back by the browser voice.</li>
            <li>English and Hindi are tested. Nine more languages are available but not yet tested.</li>
            <li>Commands are recognised in English. Replace and spell work in English answers only.</li>
            <li>Tested so far with one speaker. “Redo” is often heard as “undo”, so “put it back” also works.</li>
            <li>No login: anyone who can reach the server can open the supervisor pages. Not for maths or diagrams.</li>
          </ul>
        </section>

        <section className="band" aria-labelledby="prior-h">
          <h2 id="prior-h">Prior work</h2>
          <p>
            Madras Christian College’s in-house “Voice Chat Scribe”, SARA AI, and older prototypes limited to multiple-choice answers.
            Swarlekh differs in three ways: long descriptive answers, real eyes-free editing, and it can be self-hosted.
          </p>
        </section>
      </main>

      <footer className="home-foot">
        <p>Built for Scaler × Wispr Flow “Build for Bharat”, Round 2: inclusive education. <a href={REPO}>Source on GitHub</a>.</p>
      </footer>
    </>
  );
}
