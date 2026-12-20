import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

type Acc = { id: string; name: string; balanceCents: number; isDefault: boolean; canDelete: boolean };
const list = async (cookie: string) => (await ctx.call('GET', '/api/accounts', { cookie })).json as { items: Acc[]; totalCents: number };

describe('contas', () => {
  it('começa com uma conta e esconde a carteira Negócio sem uso', async () => {
    const u = await ctx.newUser('acc1@example.com');
    const a = await list(u.cookie);
    expect(a.items).toHaveLength(1);
    expect(a.items[0]).toMatchObject({ name: 'Pessoal', balanceCents: 0, isDefault: true, canDelete: false });
  });

  it('cria, renomeia, acerta o saldo de cada conta e apaga a vazia', async () => {
    const u = await ctx.newUser('acc2@example.com');
    const created = await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Mercado Pago', balanceCents: 5000 } });
    expect(created.status).toBe(201);
    const id = created.json.id as string;
    expect((await list(u.cookie)).items).toHaveLength(2);
    expect((await list(u.cookie)).totalCents).toBe(5000);

    expect((await ctx.call('PATCH', `/api/accounts/${id}`, { cookie: u.cookie, body: { name: 'MP' } })).status).toBe(200);
    expect((await ctx.call('POST', `/api/accounts/${id}/balance`, { cookie: u.cookie, body: { balanceCents: 12000 } })).status).toBe(200);
    const a = await list(u.cookie);
    expect(a.items.find((x) => x.id === id)).toMatchObject({ name: 'MP', balanceCents: 12000, canDelete: true });
    expect(a.items.find((x) => x.isDefault)!.balanceCents).toBe(0);

    expect((await ctx.call('DELETE', `/api/accounts/${id}`, { cookie: u.cookie })).status).toBe(200);
    expect((await list(u.cookie)).items).toHaveLength(1);
  });

  it('não apaga a conta padrão nem uma conta com lançamentos', async () => {
    const u = await ctx.newUser('acc3@example.com');
    const def = (await list(u.cookie)).items[0]!;
    expect((await ctx.call('DELETE', `/api/accounts/${def.id}`, { cookie: u.cookie })).status).toBe(409);
    const id = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Nubank' } })).json.id as string;
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: id, kind: 'income', amountCents: 1000, description: 'x', occurredOn: today } });
    const del = await ctx.call('DELETE', `/api/accounts/${id}`, { cookie: u.cookie });
    expect(del.status).toBe(409);
    expect(del.json.error).toBe('account_has_activity');
  });

  it('transferência move o saldo entre contas sem mudar entradas e saídas', async () => {
    const u = await ctx.newUser('acc4@example.com');
    const def = (await list(u.cookie)).items[0]!;
    await ctx.call('POST', `/api/accounts/${def.id}/balance`, { cookie: u.cookie, body: { balanceCents: 100000 } });
    const other = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Nubank' } })).json.id as string;

    const t = await ctx.call('POST', '/api/transfers', { cookie: u.cookie, body: { fromId: def.id, toId: other, amountCents: 30000 } });
    expect(t.status).toBe(201);
    const a = await list(u.cookie);
    expect(a.items.find((x) => x.id === def.id)!.balanceCents).toBe(70000);
    expect(a.items.find((x) => x.id === other)!.balanceCents).toBe(30000);
    expect(a.totalCents).toBe(100000);
    const summary = (await ctx.call('GET', `/api/summary?month=${today.slice(0, 7)}`, { cookie: u.cookie })).json;
    expect(JSON.stringify(summary)).not.toContain('30000');

    expect((await ctx.call('GET', '/api/transfers', { cookie: u.cookie })).json.items).toHaveLength(1);
    expect((await ctx.call('DELETE', `/api/transfers/${t.json.id}`, { cookie: u.cookie })).status).toBe(200);
    expect((await list(u.cookie)).items.find((x) => x.id === other)!.balanceCents).toBe(0);
  });

  it('valida transferências e isola uma pessoa da outra', async () => {
    const a = await ctx.newUser('acc5@example.com');
    const b = await ctx.newUser('acc6@example.com');
    const accA = (await list(a.cookie)).items[0]!;
    const accB = (await list(b.cookie)).items[0]!;
    const own = (await ctx.call('POST', '/api/accounts', { cookie: a.cookie, body: { name: 'Outra' } })).json.id as string;
    expect((await ctx.call('POST', '/api/transfers', { cookie: a.cookie, body: { fromId: accA.id, toId: accA.id, amountCents: 100 } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/transfers', { cookie: a.cookie, body: { fromId: accA.id, toId: accB.id, amountCents: 100 } })).status).toBe(404);
    expect((await ctx.call('POST', '/api/transfers', { cookie: a.cookie, body: { fromId: accA.id, toId: own, amountCents: 0 } })).status).toBe(400);
    expect((await ctx.call('PATCH', `/api/accounts/${accB.id}`, { cookie: a.cookie, body: { name: 'hack' } })).status).toBe(404);
    expect((await ctx.call('POST', `/api/accounts/${accB.id}/balance`, { cookie: a.cookie, body: { balanceCents: 1 } })).status).toBe(404);
    expect((await ctx.call('GET', '/api/accounts')).status).toBe(401);
  });

  it('o extrato acerta o saldo só da conta em que foi importado', async () => {
    const u = await ctx.newUser('acc7@example.com');
    const def = (await list(u.cookie)).items[0]!;
    const mp = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'MP', balanceCents: 777 } })).json.id as string;
    const ofx = `<OFX><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261210000000<TRNAMT>-50.00<FITID>c1<MEMO>Padaria</STMTTRN><LEDGERBAL><BALAMT>900.00<DTASOF>20261210000000</LEDGERBAL></OFX>`;
    await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: def.id, content: ofx, setBalance: true } });
    const a = await list(u.cookie);
    expect(a.items.find((x) => x.id === def.id)!.balanceCents).toBe(90000);
    expect(a.items.find((x) => x.id === mp)!.balanceCents).toBe(777);
  });
});
