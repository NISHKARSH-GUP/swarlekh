import { WriteView } from './views/Write';
import { Home } from './views/Home';
import { NotFound } from './views/NotFound';

export function App() {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return <Home />;
  if (path === '/write') return <WriteView />;
  if (path === '/demo') return <WriteView demo />;
  return <NotFound />;
}
