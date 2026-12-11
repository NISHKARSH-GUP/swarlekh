import { Component, type ReactNode } from 'react';
import { WriteView } from './views/Write';
import { Home } from './views/Home';
import { NotFound } from './views/NotFound';
import { SupervisorHome, NewPaper, SessionSheet } from './views/Supervisor';
import { Settings } from './views/Settings';

/** A page that fails to draw says so in words, with a way back, instead of going blank. */
class PageError extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(e: unknown) {
    console.error('[page]', e);
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main id="main" className="page narrow">
        <h1>This page could not be shown</h1>
        <p role="alert">Something in the saved data could not be read. Nothing was changed. Reload the page to try again.</p>
        <p><a href="/supervisor">Sessions and papers</a> · <a href="/">Home</a></p>
      </main>
    );
  }
}

function Route() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return <Home />;
  if (path === '/write') return <WriteView />;
  if (path === '/demo') return <WriteView demo />;
  if (path === '/settings') return <Settings />;
  if (path === '/supervisor') return <SupervisorHome />;
  if (path === '/supervisor/paper/new') return <NewPaper />;
  const m = path.match(/^\/supervisor\/session\/([A-Za-z0-9_-]+)$/);
  if (m) return <SessionSheet id={m[1]} />;
  return <NotFound />;
}

export function App() {
  return (
    <PageError>
      <Route />
    </PageError>
  );
}
