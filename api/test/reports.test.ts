import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

type Cat = { id: string; name: string };
async function seed(email: string) {
  const u = await ctx.newUser(email);
  const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
  const cats = (await ctx.call('GET', '/api/categories', { cookie: u.cookie })).json.items as Cat[];
  const id = (n: string) => cats.find((c) => c.name === n)!.id;
  const add = (kind: string, cents: number, date: string, description: string, categoryId?: string) =>
    ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind, amountCents: cents, occurredOn: date, description, categoryId } });
  return { u, id, add };
}

describe('relatórios', () => {
  it('soma o período, compara com o anterior e agrupa por categoria com subcategorias', async () => {
    const { u, id, add } = await seed('rep1@example.com');
    await add('income', 500000, '2026-11-05', 'Salário');
    await add('income', 600000, '2026-12-05', 'Salário');
    await add('expense', 10000, '2026-11-10', 'Mercado nov', id('Mercado'));
    await add('expense', 30000, '2026-12-10', 'Mercado dez', id('Mercado'));
    await add('expense', 20000, '2026-12-11', 'Jantar', id('Restaurantes e delivery'));
    await add('expense', 15000, '2026-12-12', 'Consulta', id('Saúde'));
    await add('expense', 5000, '2026-12-13', 'Sem categoria');
    const r = await ctx.call('GET', '/api/reports?from=2026-12-01&to=2026-12-31', { cookie: u.cookie });
    expect(r.status).toBe(200);
    expect(r.json.totals).toEqual({ incomeCents: 600000, expenseCents: 70000, netCents: 530000 });
    expect(r.json.previous).toMatchObject({ from: '2026-10-31', to: '2026-11-30', incomeCents: 500000, expenseCents: 10000 });
    const food = r.json.expenseByCategory.find((c: { name: string }) => c.name === 'Alimentação');
    expect(food.cents).toBe(50000);
    expect(food.children.map((c: { name: string; cents: number }) => [c.name, c.cents])).toEqual([['Mercado', 30000], ['Restaurantes e delivery', 20000]]);
    expect(r.json.expenseByCategory.map((c: { name: string }) => c.name)).toContain('Sem categoria');
    expect(r.json.tax.healthCents).toBe(15000);
    expect(r.json.topExpenses[0]).toMatchObject({ cents: 30000, description: 'Mercado dez' });
    const year = await ctx.call('GET', '/api/reports?from=2026-01-01&to=2026-12-31', { cookie: u.cookie });
    expect(year.json.byMonth.map((m: { month: string }) => m.month)).toEqual(['2026-11', '2026-12']);
  });

  it('valida o período e não mistura pessoas', async () => {
    const a = await seed('rep2@example.com');
    const b = await seed('rep3@example.com');
    await a.add('expense', 9900, '2026-12-01', 'x');
    expect((await ctx.call('GET', '/api/reports?from=2026-12-31&to=2026-12-01', { cookie: a.u.cookie })).status).toBe(400);
    expect((await ctx.call('GET', '/api/reports?from=2000-01-01&to=2026-12-01', { cookie: a.u.cookie })).status).toBe(400);
    expect((await ctx.call('GET', '/api/reports?from=2026-12-01', { cookie: a.u.cookie })).status).toBe(400);
    expect((await ctx.call('GET', '/api/reports?from=2026-12-01&to=2026-12-31')).status).toBe(401);
    const other = await ctx.call('GET', '/api/reports?from=2026-12-01&to=2026-12-31', { cookie: b.u.cookie });
    expect(other.json.totals.expenseCents).toBe(0);
  });

  it('exporta o CSV só do período pedido', async () => {
    const { u, add } = await seed('rep4@example.com');
    await add('expense', 1000, '2026-11-10', 'Fora');
    await add('expense', 2000, '2026-12-10', 'Dentro');
    const csv = await ctx.call('GET', '/api/export?format=csv&from=2026-12-01&to=2026-12-31', { cookie: u.cookie });
    expect(csv.body).toContain('Dentro');
    expect(csv.body).not.toContain('Fora');
    expect(csv.headers['content-disposition']).toContain('2026-12-01-a-2026-12-31');
  });
});
