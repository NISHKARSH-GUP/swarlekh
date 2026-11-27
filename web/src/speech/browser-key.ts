// A visitor's own Sarvam key, kept only in this tab's sessionStorage: the browser deletes it when the tab or
// browser closes. It is sent with each speech request to this Swarlekh server, which uses it for that request
// only and does not store or log it.
const K = 'swarlekh.sarvamKey';

export function getBrowserKey(): string | null {
  try {
    return sessionStorage.getItem(K);
  } catch {
    return null;
  }
}
export function setBrowserKey(key: string) {
  sessionStorage.setItem(K, key.trim());
}
export function clearBrowserKey() {
  sessionStorage.removeItem(K);
}
/** Headers to add to speech requests. */
export function keyHeaders(): Record<string, string> {
  const k = getBrowserKey();
  return k ? { 'x-sarvam-key': k } : {};
}
