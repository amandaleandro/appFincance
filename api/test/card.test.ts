import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cardCycle } from '../src/lib/card.js';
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

describe('ciclo do cartão', () => {
  it('fecha dia 10 e vence dia 17', () => {
    expect(cardCycle('2026-12-05', 10, 17)).toEqual({ lastClosing: '2026-11-10', nextClosing: '2026-12-10', closedDue: '2026-11-17', openDue: '2026-12-17' });
    expect(cardCycle('2026-12-10', 10, 17).nextClosing).toBe('2026-12-10'); // no dia do fechamento ainda é a fatura que fecha
    expect(cardCycle('2026-12-11', 10, 17)).toEqual({ lastClosing: '2026-12-10', nextClosing: '2027-01-10', closedDue: '2026-12-17', openDue: '2027-01-17' });
  });
  it('vencimento antes do fechamento cai no mês seguinte', () => {
    // fecha dia 25, vence dia 5
    expect(cardCycle('2026-12-28', 25, 5)).toEqual({ lastClosing: '2026-12-25', nextClosing: '2027-01-25', closedDue: '2027-01-05', openDue: '2027-02-05' });
  });
});

type Acc = { id: string; name: string; balanceCents: number; card: null | { openCents: number; closedCents: number; owedCents: number } };

describe('conta de cartão', () => {
  it('fica fora do saldo total, mostra a fatura e é paga por transferência', async () => {
    const u = await ctx.newUser('card1@example.com');
    const accounts = async () => (await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json as { items: Acc[]; totalCents: number; cardsOwedCents: number };
    const bank = (await accounts()).items[0]!.id;
    await ctx.call('POST', `/api/accounts/${bank}/balance`, { cookie: u.cookie, body: { balanceCents: 100000 } });

    expect((await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Nubank cartão', card: { closingDay: 40, dueDay: 5 } } })).status).toBe(400);
    const made = await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Nubank cartão', card: { closingDay: 28, dueDay: 28 } } });
    expect(made.status).toBe(201);
    const card = made.json.id as string;

    // compra de hoje no cartão: gasto no mês, não mexe no saldo do banco
    const cat = await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: card, kind: 'expense', amountCents: 25000, occurredOn: today, description: 'Mercado' } });
    expect(cat.status).toBe(201);
    let a = await accounts();
    expect(a.totalCents).toBe(100000);
    expect(a.cardsOwedCents).toBe(25000);
    expect(a.items.find((x) => x.id === card)!.card).toMatchObject({ owedCents: 25000 });
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(100000);

    // pagar R$ 100 da fatura: sai do banco, abate a dívida e não vira gasto novo
    const pay = await ctx.call('POST', '/api/transfers', { cookie: u.cookie, body: { fromId: bank, toId: card, amountCents: 10000, occurredOn: today } });
    expect(pay.status).toBe(201);
    a = await accounts();
    expect(a.totalCents).toBe(90000);
    expect(a.cardsOwedCents).toBe(15000);
    const month = today.slice(0, 7);
    const spent = (await ctx.call('GET', `/api/transactions?month=${month}`, { cookie: u.cookie })).json.items as { kind: string; amountCents: number }[];
    expect(spent.filter((t) => t.kind === 'expense').reduce((n, t) => n + t.amountCents, 0)).toBe(25000);
  });

  it('a conta padrão nunca é um cartão', async () => {
    const u = await ctx.newUser('card2@example.com');
    await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Cartão', card: { closingDay: 5, dueDay: 12 } } });
    const items = (await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json.items as { isDefault: boolean; card: unknown }[];
    expect(items.find((i) => i.isDefault)!.card).toBeNull();
  });
});

describe('vale alimentação', () => {
  it('tem saldo e gasto do mês, fica fora do total e nunca é a conta padrão', async () => {
    const u = await ctx.newUser('va1@example.com');
    const get = async () => (await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json as { items: { id: string; isDefault: boolean; balanceCents: number; benefit: null | { spentCents: number; creditedCents: number } }[]; totalCents: number; benefitCents: number };
    const bank = (await get()).items[0]!.id;
    await ctx.call('POST', `/api/accounts/${bank}/balance`, { cookie: u.cookie, body: { balanceCents: 50000 } });
    const va = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Vale alimentação', benefit: true } })).json.id as string;
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: va, kind: 'income', amountCents: 80000, occurredOn: today, description: 'Crédito do vale' } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: va, kind: 'expense', amountCents: 12000, occurredOn: today, description: 'Mercado' } });
    const a = await get();
    const item = a.items.find((i) => i.id === va)!;
    expect(item.balanceCents).toBe(68000);
    expect(item.benefit).toEqual({ spentCents: 12000, creditedCents: 80000 });
    expect(item.isDefault).toBe(false);
    expect(a.totalCents).toBe(50000);
    expect(a.benefitCents).toBe(68000);
    expect((await ctx.call('GET', '/api/balance', { cookie: u.cookie })).json.balanceCents).toBe(50000);
  });
});
