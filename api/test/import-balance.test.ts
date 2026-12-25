import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const ofx = (id: string, amount: string) =>
  `<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>OTHER<DTPOSTED>20261210120000<TRNAMT>${amount}<FITID>${id}<MEMO>mov</STMTTRN></BANKTRANLIST></OFX>`;

describe('saldo digitado na importação (duas contas)', () => {
  it('vale só para a conta importada; antes ia para o total e bagunçava a outra', async () => {
    const u = await ctx.newUser('bal-two@example.com');
    const nu = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Nubank', balanceCents: 1000_00 } })).json.id as string;
    const mp = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Mercado Pago', balanceCents: 200_00 } })).json.id as string;
    const r = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: mp, content: ofx('Z1', '-10.00'), typedBalanceCents: 555_00 } });
    expect(r.status).toBe(200);
    expect(r.json.balanceCents).toBe(555_00);
    const accs = (await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json.items as { id: string; balanceCents: number }[];
    expect(accs.find((a) => a.id === mp)?.balanceCents).toBe(555_00);
    expect(accs.find((a) => a.id === nu)?.balanceCents).toBe(1000_00);
  });
});
