// Speech-to-text providers behind one interface.
import type { LanguageCode } from '../../../shared/types';
import { keyHeaders } from './browser-key';

export interface SttRequest {
  kind: 'command' | 'dictation';
  /** Length of the audio, for the server's spend estimate (WAV length is read exactly on the server). */
  seconds?: number;
  language: LanguageCode;
  keyterms: string[];
}
export interface SttResponse {
  text: string;
  ms: number;
  raw?: unknown;
}
export interface SttProvider {
  name: 'sarvam' | 'mock';
  transcribe(audio: Blob, req: SttRequest): Promise<SttResponse>;
}

export class KeyNotSetError extends Error {}
export class NetworkError extends Error {}
/** Recognition refused this clip itself (400, 413, 415, 422): trying the same audio again cannot help. */
export class ClipError extends Error {}

export class SarvamStt implements SttProvider {
  name = 'sarvam' as const;
  async transcribe(audio: Blob, req: SttRequest): Promise<SttResponse> {
    const fd = new FormData();
    fd.append('file', audio, audio.type.includes('wav') ? 'clip.wav' : 'clip.webm');
    fd.append('language', req.language);
    fd.append('kind', req.kind);
    fd.append('keyterms', JSON.stringify(req.keyterms));
    if (req.seconds) fd.append('seconds', String(Math.round(req.seconds * 10) / 10));
    let res: Response;
    try {
      res = await fetch('/api/stt', { method: 'POST', body: fd, headers: keyHeaders() });
    } catch (e) {
      throw new NetworkError(String(e));
    }
    if (res.status === 503 || res.status === 401 || res.status === 402) {
      const body = await res.json().catch(() => ({}));
      // a 503 is about the key only when the server says so; any other 503 (a proxy, an outage) is retried
      if (res.status === 503 && !KEY_ERRORS.has(body.error)) throw new NetworkError(body.message || 'STT 503');
      throw new KeyNotSetError(body.error || (res.status === 401 ? 'key_rejected' : 'key_not_set'));
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      if ([400, 413, 415, 422].includes(res.status)) throw new ClipError(body.message || `STT ${res.status}`);
      throw new NetworkError(body.message || `STT ${res.status}`);
    }
    return res.json();
  }
}

const KEY_ERRORS = new Set(['key_not_set', 'creator_exhausted', 'server_key_rejected', 'key_rejected', 'own_key_empty']);

/** Returns scripted text in order. Used by tests, fixtures replay and the demo. */
export class MockStt implements SttProvider {
  name = 'mock' as const;
  private queue: { text: string; delayMs?: number }[] = [];
  constructor(script: (string | { text: string; delayMs?: number })[] = []) {
    this.push(...script);
  }
  push(...items: (string | { text: string; delayMs?: number })[]) {
    for (const i of items) this.queue.push(typeof i === 'string' ? { text: i } : i);
  }
  async transcribe(): Promise<SttResponse> {
    const next = this.queue.shift() ?? { text: '' };
    if (next.delayMs) await new Promise((r) => setTimeout(r, next.delayMs));
    return { text: next.text, ms: next.delayMs ?? 0 };
  }
}
