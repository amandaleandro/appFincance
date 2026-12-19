import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
type Cat = { id: string; name: string; kind: string; parentId: string | null };
let ctx: Ctx;
let month: string;

beforeAll(async () => {
  ctx = await setup();
  month = todayIn(ctx.config.TIMEZONE).slice(0, 7);
});
afterAll(async () => {
  await ctx.close();
});

const cats = async (cookie: string) => (await ctx.call('GET', '/api/categories', { cookie })).json.items as Cat[];
const personal = async (cookie: string) =>
  ((await ctx.call('GET', '/api/wallets', { cookie })).json.items as { id: string; kind: string }[]).find((w) => w.kind === 'personal')!.id;

describe('subcategorias', () => {
  it('quem cria a conta já tem a árvore padrão; a criação de filhas é validada', async () => {
    const u = await ctx.newUser('sub1@example.com');
    const all = await cats(u.cookie);
    const food = all.find((c) => c.name === 'Alimentação')!;
    const mercado = all.find((c) => c.name === 'Mercado')!;
    expect(mercado.parentId).toBe(food.id);
    expect(food.parentId).toBeNull();

    const ok = await ctx.call('POST', '/api/categories', { cookie: u.cookie, body: { name: 'Feira', kind: 'expense', parentId: food.id } });
    expect(ok.status).toBe(201);
    expect(ok.json.parentId).toBe(food.id);
    // um nível só
    const deep = await ctx.call('POST', '/api/categories', { cookie: u.cookie, body: { name: 'X', kind: 'expense', parentId: mercado.id } });
    expect(deep.status).toBe(422);
    // pai de outro tipo
    const wrong = await ctx.call('POST', '/api/categories', { cookie: u.cookie, body: { name: 'Y', kind: 'income', parentId: food.id } });
    expect(wrong.status).toBe(422);
    // pai de outra pessoa
    const other = await ctx.newUser('sub2@example.com');
    const foreign = await ctx.call('POST', '/api/categories', { cookie: other.cookie, body: { name: 'Z', kind: 'expense', parentId: food.id } });
    expect(foreign.status).toBe(422);
  });

  it('"adicionar sugeridas" cria só o que falta e pode ser repetido', async () => {
    const u = await ctx.newUser('sub3@example.com');
    expect((await ctx.call('POST', '/api/categories/defaults', { cookie: u.cookie, body: {} })).json.added).toBe(0);
    await ctx.owner.query("delete from categories where user_id = $1 and name in ('Mercado', 'Farmácia')", [u.id]);
    const res = await ctx.call('POST', '/api/categories/defaults', { cookie: u.cookie, body: {} });
    expect(res.json.added).toBe(2);
    expect((await cats(u.cookie)).filter((c) => c.name === 'Mercado')).toHaveLength(1);
    expect((await ctx.call('POST', '/api/categories/defaults', { cookie: u.cookie, body: {} })).json.added).toBe(0);
  });

  it('orçamento e economia somam as subcategorias na categoria de topo', async () => {
    const u = await ctx.newUser('sub4@example.com');
    const w = await personal(u.cookie);
    const all = await cats(u.cookie);
    const food = all.find((c) => c.name === 'Alimentação')!;
    const mercado = all.find((c) => c.name === 'Mercado')!;
    const rest = all.find((c) => c.name === 'Restaurantes e delivery')!;
    const spend = (cents: number, categoryId: string) =>
      ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: cents, occurredOn: `${month}-02`, categoryId } });
    await spend(10000, mercado.id);
    await spend(5000, rest.id);
    await spend(2000, food.id);

    expect((await ctx.call('PUT', `/api/budget/${mercado.id}`, { cookie: u.cookie, body: { limitCents: 1000 } })).status).toBe(422);
    expect((await ctx.call('PUT', `/api/budget/${food.id}`, { cookie: u.cookie, body: { limitCents: 30000 } })).status).toBe(200);

    const b = (await ctx.call('GET', `/api/budget?month=${month}`, { cookie: u.cookie })).json;
    const names = b.categories.map((c: { name: string }) => c.name);
    expect(names).not.toContain('Mercado');
    expect(b.categories.find((c: { name: string }) => c.name === 'Alimentação')).toMatchObject({ spentCents: 17000, limitCents: 30000 });

    const sv = (await ctx.call('GET', `/api/savings?month=${month}`, { cookie: u.cookie })).json;
    expect(sv.categories).toHaveLength(1);
    expect(sv.categories[0]).toMatchObject({ name: 'Alimentação', spentCents: 17000 });
    expect(sv.categories[0].children.map((c: { name: string; spentCents: number }) => [c.name, c.spentCents])).toEqual([
      ['Mercado', 10000],
      ['Restaurantes e delivery', 5000],
      ['Sem subcategoria', 2000],
    ]);
  });
});
