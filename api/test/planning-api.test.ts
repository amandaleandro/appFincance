import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addMonths, todayIn } from '../src/lib/dates.js';
import { daysLeftInMonth } from '../src/lib/planning.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;
let today: string;
let thisMonth: string;

beforeAll(async () => {
  ctx = await setup();
  today = todayIn(ctx.config.TIMEZONE);
  thisMonth = today.slice(0, 7);
});
afterAll(async () => {
  await ctx.close();
});

async function wallets(cookie: string) {
  const items = (await ctx.call('GET', '/api/wallets', { cookie })).json.items as { id: string; kind: string }[];
  return { business: items.find((w) => w.kind === 'business')!.id, personal: items.find((w) => w.kind === 'personal')!.id };
}
async function cats(cookie: string) {
  const items = (await ctx.call('GET', '/api/categories', { cookie })).json.items as { id: string; name: string; kind: string }[];
  const byName = (n: string) => items.find((c) => c.name === n)!.id;
  return { food: byName('Alimentação'), fun: byName('Lazer'), salary: items.find((c) => c.kind === 'income')!.id };
}
async function spend(
  cookie: string,
  walletId: string,
  kind: 'income' | 'expense',
  amountCents: number,
  occurredOn: string,
  categoryId?: string,
) {
  const res = await ctx.call('POST', '/api/transactions', {
    cookie,
    body: { walletId, kind, amountCents, occurredOn, categoryId: categoryId ?? null },
  });
  expect(res.status).toBe(201);
}
const budget = (cookie: string, month = thisMonth) => ctx.call('GET', `/api/budget?month=${month}`, { cookie });

describe('orçamento', () => {
  it('compara limite e gasto só na carteira Pessoal e calcula a cota de hoje', async () => {
    const u = await ctx.newUser('b1@example.com');
    expect((await ctx.call('PATCH', '/api/settings', { cookie: u.cookie, body: { planningScope: 'personal' } })).status).toBe(200);
    const w = await wallets(u.cookie);
    const c = await cats(u.cookie);
    expect((await ctx.call('PUT', `/api/budget/${c.food}`, { cookie: u.cookie, body: { limitCents: 60000 } })).status).toBe(200);
    expect((await ctx.call('PUT', `/api/budget/${c.fun}`, { cookie: u.cookie, body: { limitCents: 40000 } })).status).toBe(200);
    await spend(u.cookie, w.personal, 'expense', 30000, today, c.food);
    await spend(u.cookie, w.personal, 'expense', 5000, today); // sem categoria
    await spend(u.cookie, w.business, 'expense', 99999, today); // carteira Negócio não entra

    const res = await budget(u.cookie);
    expect(res.status).toBe(200);
    expect(res.json.totalLimitCents).toBe(100000);
    expect(res.json.spentCents).toBe(35000);
    expect(res.json.uncategorizedCents).toBe(5000);
    const food = res.json.categories.find((x: { name: string }) => x.name === 'Alimentação');
    expect(food).toMatchObject({ limitCents: 60000, spentCents: 30000 });
    const allowance = Math.floor(100000 / daysLeftInMonth(today));
    expect(res.json.daily).toMatchObject({
      allowanceCents: allowance,
      spentTodayCents: 35000,
      availableTodayCents: allowance - 35000,
      remainingCents: 65000,
    });
    // categorias com limite vêm primeiro
    expect(res.json.categories.slice(0, 2).every((x: { limitCents: number | null }) => x.limitCents !== null)).toBe(true);
  });

  it('por padrão conta as duas carteiras (conta bancária única)', async () => {
    const u = await ctx.newUser('b1b@example.com');
    expect((await ctx.call('GET', '/api/settings', { cookie: u.cookie })).json).toEqual({ planningScope: 'all' });
    const w = await wallets(u.cookie);
    const c = await cats(u.cookie);
    await ctx.call('PUT', `/api/budget/${c.food}`, { cookie: u.cookie, body: { limitCents: 60000 } });
    await spend(u.cookie, w.personal, 'expense', 3000, today, c.food);
    await spend(u.cookie, w.business, 'expense', 2000, today, c.food);
    expect((await budget(u.cookie)).json.spentCents).toBe(5000);
    await ctx.call('PATCH', '/api/settings', { cookie: u.cookie, body: { planningScope: 'personal' } });
    expect((await budget(u.cookie)).json.spentCents).toBe(3000);
  });

  it('a sobra das metas segue o escopo escolhido', async () => {
    const u = await ctx.newUser('b1c@example.com');
    const w = await wallets(u.cookie);
    const c = await cats(u.cookie);
    const m1 = addMonths(`${thisMonth}-01`, -1).slice(0, 8) + '05';
    await spend(u.cookie, w.business, 'income', 200000, m1, c.salary);
    await spend(u.cookie, w.personal, 'expense', 50000, m1, c.food);
    await ctx.call('POST', '/api/goals', { cookie: u.cookie, body: { name: 'M', targetCents: 1000, targetDate: addMonths(today, 1) } });
    const surplus = async () => (await ctx.call('GET', '/api/goals', { cookie: u.cookie })).json.plan.averageSurplusCents;
    expect(await surplus()).toBe(150000); // tudo junto: 2000 - 500
    await ctx.call('PATCH', '/api/settings', { cookie: u.cookie, body: { planningScope: 'personal' } });
    expect(await surplus()).toBe(-50000); // só Pessoal: a entrada ficou no Negócio
  });

  it('configuração recusa valor inválido e exige sessão', async () => {
    const u = await ctx.newUser('b1d@example.com');
    expect((await ctx.call('PATCH', '/api/settings', { cookie: u.cookie, body: { planningScope: 'x' } })).status).toBe(400);
    expect((await ctx.call('GET', '/api/settings')).status).toBe(401);
  });

  it('mês passado não tem cota diária; sem limites também não', async () => {
    const u = await ctx.newUser('b2@example.com');
    const c = await cats(u.cookie);
    expect((await budget(u.cookie)).json.daily).toBeNull();
    await ctx.call('PUT', `/api/budget/${c.food}`, { cookie: u.cookie, body: { limitCents: 1000 } });
    expect((await budget(u.cookie, '2020-01')).json.daily).toBeNull();
    expect((await budget(u.cookie)).json.daily).not.toBeNull();
  });

  it('remover o limite tira a categoria do total', async () => {
    const u = await ctx.newUser('b3@example.com');
    const c = await cats(u.cookie);
    await ctx.call('PUT', `/api/budget/${c.food}`, { cookie: u.cookie, body: { limitCents: 1000 } });
    await ctx.call('PUT', `/api/budget/${c.food}`, { cookie: u.cookie, body: { limitCents: 2500 } }); // atualiza
    expect((await budget(u.cookie)).json.totalLimitCents).toBe(2500);
    expect((await ctx.call('DELETE', `/api/budget/${c.food}`, { cookie: u.cookie })).status).toBe(204);
    expect((await budget(u.cookie)).json.totalLimitCents).toBe(0);
  });

  it('recusa limite zero, categoria de receita e categoria de outro usuário', async () => {
    const a = await ctx.newUser('b4a@example.com');
    const b = await ctx.newUser('b4b@example.com');
    const ca = await cats(a.cookie);
    const cb = await cats(b.cookie);
    expect((await ctx.call('PUT', `/api/budget/${ca.food}`, { cookie: a.cookie, body: { limitCents: 0 } })).status).toBe(400);
    expect((await ctx.call('PUT', `/api/budget/${ca.salary}`, { cookie: a.cookie, body: { limitCents: 100 } })).status).toBe(422);
    expect((await ctx.call('PUT', `/api/budget/${cb.food}`, { cookie: a.cookie, body: { limitCents: 100 } })).status).toBe(404);
    expect((await budget(b.cookie)).json.totalLimitCents).toBe(0);
    expect((await ctx.call('GET', `/api/budget?month=${thisMonth}`)).status).toBe(401);
  });

  it('sugere limites pela média dos meses fechados que têm lançamentos', async () => {
    const u = await ctx.newUser('b5@example.com');
    const w = await wallets(u.cookie);
    const c = await cats(u.cookie);
    const m1 = addMonths(`${thisMonth}-01`, -1).slice(0, 8) + '10';
    const m2 = addMonths(`${thisMonth}-01`, -2).slice(0, 8) + '10';
    await spend(u.cookie, w.personal, 'expense', 30000, m1, c.food);
    await spend(u.cookie, w.personal, 'expense', 50000, m2, c.food);
    await spend(u.cookie, w.personal, 'expense', 20000, m1, c.fun);
    await spend(u.cookie, w.personal, 'expense', 77700, today, c.fun); // mês atual não entra na média
    const res = await ctx.call('GET', '/api/budget/suggestions', { cookie: u.cookie });
    expect(res.json.basisMonths).toBe(2);
    expect(res.json.items).toEqual([
      { categoryId: c.food, name: 'Alimentação', avgCents: 40000 },
      { categoryId: c.fun, name: 'Lazer', avgCents: 10000 },
    ]);
  });
});

describe('metas', () => {
  const create = (cookie: string, body: Record<string, unknown>) => ctx.call('POST', '/api/goals', { cookie, body });
  const list = async (cookie: string) => (await ctx.call('GET', '/api/goals', { cookie })).json;

  it('calcula quanto guardar por mês e acompanha os aportes', async () => {
    const u = await ctx.newUser('g1@example.com');
    const target = addMonths(today, 4); // mês atual + 4 = 5 meses para guardar
    const res = await create(u.cookie, { name: 'Reserva', targetCents: 100000, targetDate: target });
    expect(res.status).toBe(201);
    let g = (await list(u.cookie)).items[0];
    expect(g).toMatchObject({ savedCents: 0, remainingCents: 100000, monthsLeft: 5, monthlyNeededCents: 20000, reached: false });

    const aporte = await ctx.call('POST', `/api/goals/${g.id}/contributions`, { cookie: u.cookie, body: { amountCents: 20000 } });
    expect(aporte.status).toBe(201);
    g = (await list(u.cookie)).items[0];
    expect(g).toMatchObject({ savedCents: 20000, remainingCents: 80000, monthlyNeededCents: 16000, contributedThisMonthCents: 20000 });
    expect(g.contributions).toHaveLength(1);

    await ctx.call('POST', `/api/goals/${g.id}/contributions`, { cookie: u.cookie, body: { amountCents: 80000 } });
    g = (await list(u.cookie)).items[0];
    expect(g).toMatchObject({ reached: true, remainingCents: 0, monthlyNeededCents: 0 });
  });

  it('o plano soma só metas ativas e não alcançadas, e compara com a sobra média', async () => {
    const u = await ctx.newUser('g2@example.com');
    const w = await wallets(u.cookie);
    const c = await cats(u.cookie);
    const m1 = addMonths(`${thisMonth}-01`, -1).slice(0, 8) + '05';
    await spend(u.cookie, w.personal, 'income', 100000, m1, c.salary);
    await spend(u.cookie, w.personal, 'expense', 30000, m1, c.food);
    const target = addMonths(today, 1); // 2 meses
    const a = (await create(u.cookie, { name: 'A', targetCents: 10000, targetDate: target })).json.id;
    await create(u.cookie, { name: 'B', targetCents: 20000, targetDate: target });
    await ctx.call('PATCH', `/api/goals/${a}`, { cookie: u.cookie, body: { status: 'archived' } });
    const { plan } = await list(u.cookie);
    expect(plan).toMatchObject({ totalMonthlyNeededCents: 10000, basisMonths: 1, averageSurplusCents: 70000 });
  });

  it('sem histórico, a sobra média é desconhecida (não zero)', async () => {
    const u = await ctx.newUser('g3@example.com');
    expect((await list(u.cookie)).plan.averageSurplusCents).toBeNull();
  });

  it('recusa prazo no passado, aporte em meta arquivada e valores inválidos', async () => {
    const u = await ctx.newUser('g4@example.com');
    expect((await create(u.cookie, { name: 'X', targetCents: 1000, targetDate: '2020-01-01' })).status).toBe(400);
    expect((await create(u.cookie, { name: 'X', targetCents: 0, targetDate: addMonths(today, 1) })).status).toBe(400);
    const id = (await create(u.cookie, { name: 'Y', targetCents: 1000, targetDate: addMonths(today, 1) })).json.id;
    expect((await ctx.call('POST', `/api/goals/${id}/contributions`, { cookie: u.cookie, body: { amountCents: 0 } })).status).toBe(400);
    await ctx.call('PATCH', `/api/goals/${id}`, { cookie: u.cookie, body: { status: 'archived' } });
    const res = await ctx.call('POST', `/api/goals/${id}/contributions`, { cookie: u.cookie, body: { amountCents: 100 } });
    expect(res.status).toBe(409);
  });

  it('apagar um aporte lançado errado devolve o saldo', async () => {
    const u = await ctx.newUser('g5@example.com');
    const id = (await create(u.cookie, { name: 'Z', targetCents: 5000, targetDate: addMonths(today, 2) })).json.id;
    const contribution = (await ctx.call('POST', `/api/goals/${id}/contributions`, { cookie: u.cookie, body: { amountCents: 1000 } })).json.id;
    expect((await ctx.call('DELETE', `/api/goals/${id}/contributions/${contribution}`, { cookie: u.cookie })).status).toBe(204);
    expect((await list(u.cookie)).items[0].savedCents).toBe(0);
    expect((await ctx.call('DELETE', `/api/goals/${id}/contributions/${contribution}`, { cookie: u.cookie })).status).toBe(404);
  });

  it('outro usuário não vê, não aporta e não altera', async () => {
    const a = await ctx.newUser('g6a@example.com');
    const b = await ctx.newUser('g6b@example.com');
    const id = (await create(a.cookie, { name: 'Do A', targetCents: 5000, targetDate: addMonths(today, 2) })).json.id;
    const contribution = (await ctx.call('POST', `/api/goals/${id}/contributions`, { cookie: a.cookie, body: { amountCents: 100 } })).json.id;
    expect((await list(b.cookie)).items).toHaveLength(0);
    expect((await ctx.call('POST', `/api/goals/${id}/contributions`, { cookie: b.cookie, body: { amountCents: 100 } })).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/goals/${id}`, { cookie: b.cookie, body: { name: 'invadido' } })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/goals/${id}/contributions/${contribution}`, { cookie: b.cookie })).status).toBe(404);
    expect((await list(a.cookie)).items[0]).toMatchObject({ name: 'Do A', savedCents: 100 });
  });
});
