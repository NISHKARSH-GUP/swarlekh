import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { App } from './App';
import './styles/fonts';
import './styles/app.css';

// Render synchronously so the page transition reveals real content, not an empty root.
const root = createRoot(document.getElementById('root')!);
flushSync(() => root.render(<App />));
