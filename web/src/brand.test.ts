import { describe, expect, it } from 'vitest';
import { introTexts, inviteLink, readInvite } from './brand';

describe('marca e convite', () => {
  it('lê de volta o código do link gerado e recusa o resto', () => {
    const token = 'aB3_-'.repeat(8) + 'xyz';
    expect(readInvite(new URL(inviteLink('https://app.example.com', token)).hash)).toBe(token);
    for (const h of ['', '#convite=', '#convite=curto', `#convite=${token}extra`, `#outro=${token}`]) expect(readInvite(h)).toBeUndefined();
  });
  it('empresa tem texto próprio na entrada', () => {
    expect(introTexts({ name: null, profile: 'business', logo: false }).title).toContain('empresa');
    expect(introTexts({ name: null, profile: 'personal', logo: false }).title).toBe('Seu dinheiro, com clareza.');
  });
});
