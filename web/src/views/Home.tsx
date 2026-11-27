// Main screen placeholder for the walking slice; the full judges' page comes later.
export function Home() {
  return (
    <main className="page narrow" id="main">
      <p className="eyebrow">Swarlekh</p>
      <h1 className="display">Write exam answers by voice, without looking at the screen.</h1>
      <p className="lede">It reads each question aloud, takes the answer by dictation, and lets the student review and correct it by voice.</p>
      <p><a className="btn primary" href="/write">Start writing</a></p>
    </main>
  );
}
