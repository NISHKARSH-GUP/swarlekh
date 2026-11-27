// The server hedges slow Sarvam calls: a second identical call after HEDGE_MS, first success wins.
import { describe, it, expect, vi, afterEach } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

describe('hedged Sarvam requests', () => {
  it('a slow first call is overtaken by the hedge', async () => {
    process.env.SARVAM_API_KEY = 'k';
    process.env.HEDGE_MS = '100';
    vi.resetModules();
    let n = 0;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: { signal: AbortSignal }) => {
      const me = ++n;
      await new Promise((r, j) => {
        const t = setTimeout(r, me === 1 ? 2000 : 20);
        init.signal.addEventListener('abort', () => { clearTimeout(t); j(new Error('aborted')); });
      });
      return new Response(JSON.stringify({ transcript: `call ${me}` }), { status: 200 });
    }));
    const { sarvamStt } = await import('../../server/src/sarvam');
    const t0 = Date.now();
    const r = await sarvamStt(Buffer.from('x'), 'audio/wav', {});
    expect(r.transcript).toBe('call 2');
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(n).toBe(2);
  });

  it('a fast call makes no second request; a 4xx is not retried', async () => {
    process.env.SARVAM_API_KEY = 'k';
    process.env.HEDGE_MS = '100';
    vi.resetModules();
    const f = vi.fn(async () => new Response(JSON.stringify({ transcript: 'ok' }), { status: 200 }));
    vi.stubGlobal('fetch', f);
    const { sarvamStt } = await import('../../server/src/sarvam');
    expect((await sarvamStt(Buffer.from('x'), 'audio/wav', {})).transcript).toBe('ok');
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn(async () => new Response(JSON.stringify({ error: { message: 'bad' } }), { status: 400 }));
    vi.stubGlobal('fetch', g);
    await expect(sarvamStt(Buffer.from('x'), 'audio/wav', {})).rejects.toThrow('Sarvam STT 400');
    await new Promise((r) => setTimeout(r, 200));
    expect(g).toHaveBeenCalledTimes(1);
  });
});
