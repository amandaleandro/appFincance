import { describe, expect, it } from 'vitest';
import { PARTNERS, SUPPORT } from './partners';

describe('partners', () => {
  it('só aceita links https, sem repetir id', () => {
    const ids = new Set<string>();
    for (const p of PARTNERS) {
      expect(p.url.startsWith('https://')).toBe(true);
      expect(ids.has(p.id)).toBe(false);
      ids.add(p.id);
      expect(p.blurb.length).toBeGreaterThan(10);
    }
  });
  it('a chave Pix não tem espaços nas pontas', () => {
    expect(SUPPORT.pixKey).toBe(SUPPORT.pixKey.trim());
  });
});
