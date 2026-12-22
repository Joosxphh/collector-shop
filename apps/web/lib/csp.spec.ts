// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { contentSecurityPolicy } from './csp';

const base = { nonce: 'abc', issuerOrigin: 'https://auth.collector.test' };

describe('contentSecurityPolicy', () => {
  it('n’autorise en production que les scripts et styles porteurs du nonce', () => {
    const csp = contentSecurityPolicy({ ...base, dev: false, https: true });
    expect(csp).toContain("script-src 'self' 'nonce-abc' 'strict-dynamic';");
    expect(csp).toContain("style-src 'self' 'nonce-abc';");
    expect(csp).toContain("form-action 'self' https://auth.collector.test");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('upgrade-insecure-requests');
    expect(csp).not.toContain('unsafe');
  });

  it('assouplit le développement local (rechargement à chaud)', () => {
    const csp = contentSecurityPolicy({ ...base, dev: true, https: false });
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("connect-src 'self' ws:");
    expect(csp).not.toContain('upgrade-insecure-requests');
  });
});
