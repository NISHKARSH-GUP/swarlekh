export function NotFound() {
  return (
    <main className="page narrow" id="main">
      <p className="eyebrow">Error 404</p>
      <h1 className="display">This page is not on the paper.</h1>
      <p className="lede">The address may be mistyped, or the page has moved.</p>
      <p><a className="btn primary" href="/">Go to the main screen</a></p>
    </main>
  );
}
