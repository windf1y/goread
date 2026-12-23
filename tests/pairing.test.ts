import { describe, expect, it } from 'vitest';
import { buildPairingUri, isLoopbackOrigin, normalizePhoneOrigin } from '../src/pairing';

describe('phone pairing helpers', () => {
  it('normalizes HTTP(S) origins and strips default ports', () => {
    expect(normalizePhoneOrigin('  HTTP://Reader.Example.com:80/  ')).toBe('http://reader.example.com');
    expect(normalizePhoneOrigin('https://reader.example.com:443/')).toBe('https://reader.example.com');
    expect(normalizePhoneOrigin('http://192.168.1.8:8787')).toBe('http://192.168.1.8:8787');
    expect(normalizePhoneOrigin('https://reader.example.com:8443/')).toBe('https://reader.example.com:8443');
    expect(normalizePhoneOrigin('http://[::1]:8787/')).toBe('http://[::1]:8787');
  });

  it('rejects addresses that are not root HTTP(S) origins', () => {
    for (const value of [
      '',
      'reader.example.com',
      '192.168.1.8:8787',
      'ftp://reader.example.com',
      'javascript:alert(1)',
      'https://user:pass@reader.example.com',
      'https://reader.example.com/goread',
      'https://reader.example.com/?source=app',
      'https://reader.example.com/#read',
      'http://example.com:0',
      'http://example.com:99999',
      'http://exa mple.com',
    ]) {
      expect(normalizePhoneOrigin(value), value).toBeNull();
    }
  });

  it('detects local-only origins that a phone cannot reach', () => {
    expect(isLoopbackOrigin('http://localhost:8787')).toBe(true);
    expect(isLoopbackOrigin('http://127.0.0.1:8787')).toBe(true);
    expect(isLoopbackOrigin('http://[::1]:8787')).toBe(true);
    expect(isLoopbackOrigin('http://192.168.1.8:8787')).toBe(false);
    expect(isLoopbackOrigin('https://reader.example.com')).toBe(false);
    expect(isLoopbackOrigin('not a url')).toBe(false);
  });

  it('encodes the server and code inside the goread://pair payload', () => {
    const lan = buildPairingUri('http://192.168.1.8:8787', 'ABCD-EFGH-JKLM');
    expect(lan).toBe('goread://pair?server=http%3A%2F%2F192.168.1.8%3A8787&code=ABCD-EFGH-JKLM');
    const parsed = new URL(lan);
    expect(parsed.protocol).toBe('goread:');
    expect(parsed.host).toBe('pair');
    expect(parsed.searchParams.get('server')).toBe('http://192.168.1.8:8787');
    expect(parsed.searchParams.get('code')).toBe('ABCD-EFGH-JKLM');
    // Ampersands and query-like text in a server value can never break the payload.
    expect(buildPairingUri('https://reader.example.com', 'ABCD-EFGH-JKLM')).toBe(
      'goread://pair?server=https%3A%2F%2Freader.example.com&code=ABCD-EFGH-JKLM',
    );
  });
});
