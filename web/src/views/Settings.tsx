// Speech key page: paste your own Sarvam key. It goes to the Swarlekh server on this computer only.
import { useEffect, useState } from 'react';

interface KeyState {
  sarvam: boolean;
  source: 'env' | 'saved' | null;
  hint: string | null;
  canEdit?: boolean;
  envKey?: boolean;
}

export function Settings() {
  const [st, setSt] = useState<KeyState | null>(null);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const load = () => fetch('/api/settings').then((r) => r.json()).then(setSt).catch(() => setSt(null));
  useEffect(() => void load(), []);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const r = await fetch('/api/settings/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) });
    const body = await r.json().catch(() => ({}));
    setBusy(false);
    if (r.ok) {
      setKey('');
      setMsg({ text: 'Key checked with Sarvam and saved. It is in use now: open Start writing to try it.', ok: true });
    } else setMsg({ text: body.message || 'Could not save the key.', ok: false });
    void load();
  };
  const remove = async () => {
    const r = await fetch('/api/settings/key', { method: 'DELETE' });
    const b = await r.json().catch(() => ({}));
    setMsg(r.ok ? { text: b.sarvam ? 'Pasted key removed. Using the key from .env again.' : 'Key removed from this server.', ok: true } : { text: 'Could not remove the key.', ok: false });
    void load();
  };

  return (
    <>
      <header className="home-nav">
        <a href="/" className="brand">Swarlekh</a>
        <nav aria-label="Main">
          <a href="/demo">Demo</a>
          <a href="/write?new">Try it</a>
          <a href="/supervisor">Supervisor</a>
          <a href="/settings" aria-current="page">Speech key</a>
          <a href="https://github.com/NISHKARSH-GUP/swarlekh">Source</a>
        </nav>
      </header>
      <main id="main" className="page narrow">
        <h1>Speech key</h1>
        <p className="lede">
          Voice input and the Sarvam voice need your own <a href="https://dashboard.sarvam.ai">Sarvam AI</a> API key.
          Without one, Swarlekh still works with typed input and the browser voice, and the demo needs no key.
        </p>

        <section aria-labelledby="status-h" className="key-status">
          <h2 id="status-h">Status</h2>
          {!st ? (
            <p>Checking…</p>
          ) : st.sarvam ? (
            <p role="status"><strong>Key set</strong> ({st.hint}){st.source === 'env' ? ', from the server’s .env file.' : ', pasted here and saved on this server.'}</p>
          ) : (
            <p role="status"><strong>No key set.</strong> Swarlekh is using typed input and the browser voice.</p>
          )}
        </section>

        {st && st.canEdit === false && (
          <p role="note">For safety, the key can only be set from the computer running Swarlekh. Open this page at <code>http://localhost:3000/settings</code> on that computer.</p>
        )}

        {st && st.canEdit && (
          <form className="form" onSubmit={save}>
            <label htmlFor="key">{st.sarvam ? 'Use a different key' : 'Paste your Sarvam API key'}</label>
            <input id="key" type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} required aria-describedby="key-help" />
            <p className="hint" id="key-help">
              The key goes once to the Swarlekh server on this computer, which checks it with one short Sarvam request and
              saves it in its own data folder. It works straight away, with no restart. It is never sent back to the
              browser, stored in the repository, or shared. Requests use your Sarvam account.
              {st.envKey ? ' A key pasted here is used instead of the one in .env; remove it to go back.' : ''}
            </p>
            <div className="actions">
              <button className="btn primary" type="submit" disabled={busy || !key.trim()}>{busy ? 'Checking with Sarvam…' : 'Check and save'}</button>
              {st.source === 'saved' && <button className="btn danger-btn" type="button" onClick={() => void remove()}>{st.envKey ? 'Remove key (go back to the .env key)' : 'Remove key'}</button>}
            </div>
          </form>
        )}
        {msg && <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? '' : 'err-text'}>{msg.text}</p>}
        {st?.sarvam && <p><a className="btn" href="/write?new">Start writing</a></p>}
      </main>
    </>
  );
}
