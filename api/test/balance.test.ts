import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ofxBalance } from '../src/lib/statement.js';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
let today: string;
beforeAll(async () => {
  ctx = await setup();
  today = todayIn(ctx.config.TIMEZONE);
});
afterAll(async () => {
  await ctx.close();
});

describe('saldo da conta', () => {
  it('começa em zero, acerta pelo valor informado e depois soma e subtrai', async () => {
    const u = await ctx.newUser('bal1@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(0);

    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'income', amountCents: 10000, description: 'x', occurredOn: today } });
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(10000);

    const set = await ctx.call('POST', '/api/balance', { cookie: u.cookie, body: { balanceCents: 250000 } });
    expect(set.json).toMatchObject({ balanceCents: 250000, asOf: today });

    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 4000, description: 'y', occurredOn: today } });
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(246000);
  });

  it('aplicação tira do saldo e resgate devolve', async () => {
    const u = await ctx.newUser('bal2@example.com');
    await ctx.call('POST', '/api/balance', { cookie: u.cookie, body: { balanceCents: 100000 } });
    const inv = await ctx.call('POST', '/api/investments', { cookie: u.cookie, body: { name: 'CDB', valueCents: 0 } });
    const id = inv.json.id as string;
    await ctx.call('POST', `/api/investments/${id}/movements`, { cookie: u.cookie, body: { kind: 'deposit', amountCents: 30000, movedOn: today } });
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(70000);
    await ctx.call('POST', `/api/investments/${id}/movements`, { cookie: u.cookie, body: { kind: 'withdrawal', amountCents: 10000, movedOn: today } });
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(80000);
  });

  it('validação e isolamento entre pessoas', async () => {
    const a = await ctx.newUser('bal3@example.com');
    const b = await ctx.newUser('bal4@example.com');
    await ctx.call('POST', '/api/balance', { cookie: a.cookie, body: { balanceCents: 5000 } });
    expect((await ctx.call('GET', '/api/balance', { cookie: b.cookie })).json.balanceCents).toBe(0);
    expect((await ctx.call('POST', '/api/balance', { cookie: a.cookie, body: { balanceCents: 1.5 } })).status).toBe(400);
    expect((await ctx.call('GET', '/api/balance')).status).toBe(401);
  });

  it('usa o saldo do extrato OFX quando a pessoa pede', async () => {
    const u = await ctx.newUser('bal5@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
    const ofx = `<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210000000<TRNAMT>-50.00<FITID>b1<MEMO>Padaria</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261211000000<TRNAMT>200.00<FITID>b2<MEMO>Recebimento</STMTTRN>
</BANKTRANLIST><LEDGERBAL><BALAMT>1234.56<DTASOF>20261211000000</LEDGERBAL></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
    const pv = await ctx.call('POST', '/api/imports/preview', { cookie: u.cookie, body: { walletId: w, content: ofx } });
    expect(pv.json.statementBalance).toEqual({ cents: 123456, on: '2026-12-11' });
    const ok = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, setBalance: true } });
    expect(ok.json.balanceCents).toBe(123456);
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(123456);
  });

  it('ofxBalance ignora arquivo sem saldo', () => {
    expect(ofxBalance('<OFX><STMTTRN><FITID>1</STMTTRN></OFX>')).toBeNull();
  });
});
