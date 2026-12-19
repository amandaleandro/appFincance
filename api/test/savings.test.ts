import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;
let today: string;
let month: string;

beforeAll(async () => {
  ctx = await setup();
  today = todayIn(ctx.config.TIMEZONE);
  month = today.slice(0, 7);
});
afterAll(async () => {
  await ctx.close();
});

async function ids(cookie: string) {
  const w = (await ctx.call('GET', '/api/wallets', { cookie })).json.items as { id: string; kind: string }[];
  const c = (await ctx.call('GET', '/api/categories', { cookie })).json.items as { id: string; name: string; kind: string }[];
  return {
    wallet: w.find((x) => x.kind === 'personal')!.id,
    food: c.find((x) => x.name === 'Alimentação')!.id,
    fun: c.find((x) => x.name === 'Lazer')!.id,
    income: c.find((x) => x.kind === 'income')!.id,
  };
}
const spend = (cookie: string, walletId: string, cents: number, on: string, categoryId: string | null) =>
  ctx.call('POST', '/api/transactions', { cookie, body: { walletId, kind: 'expense', amountCents: cents, occurredOn: on, categoryId } });

describe('economia e categoria na agenda', () => {
  it('mostra o gasto por categoria contra a média, o sem categoria e os compromissos agendados', async () => {
    const u = await ctx.newUser('eco1@example.com');
    const i = await ids(u.cookie);
    const prev = addMonths(`${month}-01`, -1);
    await spend(u.cookie, i.wallet, 20000, prev, i.food); // média 200,00 de alimentação
    await spend(u.cookie, i.wallet, 30000, `${month}-01`, i.food); // este mês 300,00: 50% acima
    await spend(u.cookie, i.wallet, 5000, `${month}-02`, i.fun);
    await spend(u.cookie, i.wallet, 2500, `${month}-02`, null);
    await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'Celular', direction: 'payable', schedule: { mode: 'equal', totalCents: 30000, count: 3, firstDueOn: today } },
    });
    const res = await ctx.call('GET', `/api/savings?month=${month}`, { cookie: u.cookie });
    expect(res.status).toBe(200);
    expect(res.json.spentCents).toBe(37500);
    expect(res.json.uncategorizedCents).toBe(2500);
    const food = res.json.categories.find((c: { name: string }) => c.name === 'Alimentação');
    expect(food).toMatchObject({ spentCents: 30000, avgCents: 20000, overAvgPct: 50 });
    expect(res.json.categories[0].name).toBe('Alimentação'); // maior gasto primeiro
    expect(res.json.commitments).toEqual([
      expect.objectContaining({ name: 'Celular', remaining: 3, nextCents: 10000, totalCents: 30000 }),
    ]);
  });

  it('exige login e isola os dados de cada pessoa', async () => {
    expect((await ctx.call('GET', `/api/savings?month=${month}`)).status).toBe(401);
    const a = await ctx.newUser('eco2@example.com');
    const b = await ctx.newUser('eco3@example.com');
    const i = await ids(a.cookie);
    await spend(a.cookie, i.wallet, 1000, `${month}-01`, i.food);
    const res = await ctx.call('GET', `/api/savings?month=${month}`, { cookie: b.cookie });
    expect(res.json.spentCents).toBe(0);
  });

  it('categoria da agenda vai para o lançamento ao pagar, e precisa combinar com o tipo', async () => {
    const u = await ctx.newUser('eco4@example.com');
    const i = await ids(u.cookie);
    const bad = await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'X', direction: 'payable', categoryId: i.income, schedule: { mode: 'equal', totalCents: 1000, count: 1, firstDueOn: today } },
    });
    expect(bad.status).toBe(422);
    const ok = await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'Mercado do mês', direction: 'payable', categoryId: i.food, schedule: { mode: 'equal', totalCents: 2000, count: 2, firstDueOn: today } },
    });
    expect(ok.status).toBe(201);
    const open = (await ctx.call('GET', '/api/installments', { cookie: u.cookie })).json.items as { id: string }[];
    expect((await ctx.call('POST', `/api/installments/${open[0]!.id}/pay`, { cookie: u.cookie, body: {} })).status).toBe(200);
    const tx = (await ctx.call('GET', `/api/transactions?month=${month}`, { cookie: u.cookie })).json.items as { categoryId: string | null; source: string }[];
    expect(tx).toHaveLength(1);
    expect(tx[0]).toMatchObject({ categoryId: i.food, source: 'installment' });
  });
});
