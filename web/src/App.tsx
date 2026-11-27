import { WriteView } from './views/Write';
import { Home } from './views/Home';
import { NotFound } from './views/NotFound';
import { SupervisorHome, NewPaper, SessionSheet } from './views/Supervisor';
import { Settings } from './views/Settings';

export function App() {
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
