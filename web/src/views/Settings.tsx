// Speech key page. Two ways to use your own Sarvam key:
//  1. In this browser tab only (works on the live site): kept in sessionStorage, deleted when the tab closes.
//  2. Saved on this server (only from the computer running Swarlekh).
import { useEffect, useState } from 'react';
import { getBrowserKey, setBrowserKey, clearBrowserKey } from '../speech/browser-key';

interface Usage {
  spent: number;
  start: number | null;
  left: number | null;
  exhausted: boolean;
  since: string;
}
interface KeyState {
  sarvam: boolean;
  shared?: boolean;
  usage?: Usage | null;
  source: 'env' | 'saved' | null;
  hint: string | null;
  canEdit?: boolean;
  envKey?: boolean;
}
type Msg = { text: string; ok: boolean } | null;
const last4 = (k: string) => `…${k.slice(-4)}`;

export function Settings() {
  const [st, setSt] = useState<KeyState | null>(null);
  const [tabKey, setTabKey] = useState<string | null>(getBrowserKey());
  const [mine, setMine] = useState('');
  const [server, setServer] = useState('');
  const [busy, setBusy] = useState<'tab' | 'server' | null>(null);
  const [msgTab, setMsgTab] = useState<Msg>(null);
  const [msgServer, setMsgServer] = useState<Msg>(null);
  const load = () => fetch('/api/settings').then((r) => r.json()).then(setSt).catch(() => setSt(null));
  useEffect(() => void load(), []);

  const saveTab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return; // already checking (the button stays focusable while it does)
    setBusy('tab');
    setMsgTab(null);
    const r = await fetch('/api/settings/check-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: mine }) });
    const body = await r.json().catch(() => ({}));
    setBusy(null);
    if (r.ok) {
      setBrowserKey(mine);
      setTabKey(mine.trim());
      setMine('');
      setMsgTab({ text: 'Key checked with Sarvam and kept in this tab. It is in use now: open Start writing to try it.', ok: true });
    } else setMsgTab({ text: body.message || 'Could not check the key.', ok: false });
  };
  const removeTab = () => {
    clearBrowserKey();
    setTabKey(null);
    setMsgTab({ text: 'Key removed from this tab.', ok: true });
  };

  const saveServer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy('server');
    setMsgServer(null);
    const r = await fetch('/api/settings/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: server }) });
    const body = await r.json().catch(() => ({}));
    setBusy(null);
    if (r.ok) {
      setServer('');
      setMsgServer({ text: 'Key checked with Sarvam and saved on this server. It is in use now.', ok: true });
    } else setMsgServer({ text: body.message || 'Could not save the key.', ok: false });
    void load();
  };
  const removeServer = async () => {
    const r = await fetch('/api/settings/key', { method: 'DELETE' });
    const b = await r.json().catch(() => ({}));
    setMsgServer(r.ok ? { text: b.sarvam ? 'Saved key removed. Using the key from .env again.' : 'Key removed from this server.', ok: true } : { text: 'Could not remove the key.', ok: false });
    void load();
  };

  const u = st?.usage;
  const creatorOut = Boolean(st?.shared && u?.exhausted);
  const inUse = tabKey
    ? `your key in this tab (${last4(tabKey)})`
    : st?.sarvam && !creatorOut
      ? st.shared
        ? 'the creator’s key, shared for this demo'
        : `the key ${st.source === 'env' ? 'in the server’s .env file' : 'saved on this server'} (${st.hint})`
      : null;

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
          Voice input and the Sarvam voice need a <a href="https://dashboard.sarvam.ai">Sarvam AI</a> API key, and speech is billed to that key’s
          account. Without one, Swarlekh still works with typed input, and the demo needs no key.
        </p>

        <section aria-labelledby="status-h" className="key-status">
          <h2 id="status-h">In use now</h2>
          <p role="status">{!st && !tabKey ? 'Checking…' : inUse ? <>Speech uses <strong>{inUse}</strong>.</> : <><strong>No key.</strong> Swarlekh is using typed input and the browser voice.</>}</p>
          {u && (st?.shared || st?.canEdit) && (
            <p className="credits" data-testid="credits">
              {u.left !== null ? (
                <>
                  {st?.shared ? 'Creator’s credits' : 'Credits on this server’s key'}: about <strong>{u.left.toFixed(2)}</strong> of {u.start} left
                </>
              ) : (
                <>Spent through this server: about <strong>{u.spent.toFixed(2)}</strong> credits</>
              )}
              {' '}<span className="meta">(estimated from Sarvam’s prices since {new Date(u.since).toLocaleDateString()}; your own key is never counted)</span>
              {u.exhausted && <><br /><strong>Used up.</strong> Add your own key below to keep using voice.</>}
            </p>
          )}
          {inUse && <p><a className="btn" href="/write?new">Start writing</a></p>}
        </section>

        <section aria-labelledby="tab-h" className="key-block">
          <h2 id="tab-h">{st?.shared ? 'Use your own key instead' : 'Use your own key in this tab'}</h2>
          <p>
            {st?.shared ? 'Your key replaces the creator’s key for you only, in this tab. ' : ''}
            Your key is kept only in this browser tab’s session storage. <strong>The browser deletes it when you close the tab</strong>
            {st?.shared ? ', and the next visit starts on the creator’s key again' : ''}. It is not
            saved on the server or in a cookie. It travels with each speech request to this Swarlekh server, which passes it to Sarvam for that
            request only and does not store or log it.
          </p>
          {tabKey ? (
            <div className="actions">
              <p className="tab-key">Key in this tab: <strong>{last4(tabKey)}</strong></p>
              <button className="btn danger-btn" type="button" onClick={removeTab}>Remove it now</button>
            </div>
          ) : (
            <form className="form" onSubmit={saveTab}>
              <label htmlFor="tab-key">Your Sarvam API key</label>
              <input id="tab-key" type="password" autoComplete="off" spellCheck={false} value={mine} onChange={(e) => setMine(e.target.value)} required />
              <button className="btn primary" type="submit" disabled={!mine.trim()} aria-disabled={busy !== null}>{busy === 'tab' ? 'Checking with Sarvam…' : 'Check and use in this tab'}</button>
            </form>
          )}
          {msgTab && <p role={msgTab.ok ? 'status' : 'alert'} className={msgTab.ok ? '' : 'err-text'}>{msgTab.text}</p>}
        </section>

        {st?.canEdit && (
          <section aria-labelledby="server-h" className="key-block">
            <h2 id="server-h">Or save a key on this computer’s server</h2>
            <p>
              For your own installation. The key is saved in the server’s data folder, readable only by the server, and stays after a restart.
              The page shows only the last four characters. This option appears only on the computer running Swarlekh.
              {st.envKey ? ' A key saved here is used instead of the one in .env; remove it to go back.' : ''}
            </p>
            <form className="form" onSubmit={saveServer}>
              <label htmlFor="server-key">{st.source === 'saved' ? 'Replace the saved key' : 'Key to save on this server'}</label>
              <input id="server-key" type="password" autoComplete="off" spellCheck={false} value={server} onChange={(e) => setServer(e.target.value)} required />
              <div className="actions">
                <button className="btn" type="submit" disabled={!server.trim()} aria-disabled={busy !== null}>{busy === 'server' ? 'Checking with Sarvam…' : 'Check and save on server'}</button>
                {st.source === 'saved' && <button className="btn danger-btn" type="button" onClick={() => void removeServer()}>{st.envKey ? 'Remove saved key (go back to .env)' : 'Remove saved key'}</button>}
              </div>
            </form>
            {msgServer && <p role={msgServer.ok ? 'status' : 'alert'} className={msgServer.ok ? '' : 'err-text'}>{msgServer.text}</p>}
          </section>
        )}
      </main>
    </>
  );
}
