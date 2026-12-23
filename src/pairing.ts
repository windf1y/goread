/** Helpers shared by the web pairing dialog and its tests. */

/**
 * Returns the canonical origin for a manually entered phone-reachable server
 * address. Only HTTP(S) origins are accepted; a path/query/userinfo is rejected
 * because the Android app serves the web client from the root of the server.
 */
export function normalizePhoneOrigin(raw: string): string | null {
  try {
    const value = raw.trim();
    if (!/^https?:\/\//i.test(value)) return null;
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    if (url.pathname !== '/' || url.search || url.hash) return null;
    // URL accepts port 0 as syntactically valid, but no reachable HTTP server
    // listens on it and the Android client rejects it too.
    if (url.port === '0') return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function isLoopbackOrigin(origin: string): boolean {
  try {
    const hostname = new URL(origin).hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
  } catch {
    return false;
  }
}

/** Payload encoded in the QR. Both values are URI components, never raw delimiters. */
export function buildPairingUri(serverOrigin: string, code: string): string {
  return `goread://pair?server=${encodeURIComponent(serverOrigin)}&code=${encodeURIComponent(code)}`;
}
