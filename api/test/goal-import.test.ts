import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const ofx = (id: string, amount: string, memo: string) =>
  `<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>OTHER<DTPOSTED>20261210120000<TRNAMT>${amount}<FITID>${id}<MEMO>${memo}</STMTTRN></BANKTRANLIST></OFX>`;

describe('aporte em meta pelo extrato', () => {
  it('soma na meta a aplicação escolhida, uma vez só, e recusa meta de outra pessoa', async () => {
    const u = await ctx.newUser('gi1@example.com');
    const other = await ctx.newUser('gi2@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    const inv = (await ctx.call('POST', '/api/investments', { cookie: u.cookie, body: { name: 'Caixinha' } })).json.id as string;
    const goal = (await ctx.call('POST', '/api/goals', { cookie: u.cookie, body: { name: 'Viagem', targetCents: 500000, targetDate: '2027-12-01' } })).json.id as string;
    const foreign = (await ctx.call('POST', '/api/goals', { cookie: other.cookie, body: { name: 'Outra', targetCents: 500000, targetDate: '2027-12-01' } })).json.id as string;
    const file = ofx('g1', '-80.00', 'Aplicação Caixinha');
    const base = { walletId: w, content: file, overrides: {}, investments: { g1: inv } };

    const bad = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { ...base, goals: { g1: foreign } } });
    expect(bad.status).toBeGreaterThanOrEqual(400);

    const ok = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { ...base, goals: { g1: goal } } });
    expect(ok.json).toMatchObject({ invested: 1, toGoals: 1 });
    const again = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { ...base, goals: { g1: goal } } });
    expect(again.json.toGoals).toBe(0);
    const goals = (await ctx.call('GET', '/api/goals', { cookie: u.cookie })).json.items[0];
    expect(goals.savedCents).toBe(8000);
  });
});
