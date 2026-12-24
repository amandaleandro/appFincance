import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.app.close();
});

const mk = async (cookie: string, body: object) => (await ctx.call('POST', '/api/v2/accounts', { cookie, body })).json.id as string;
const month = new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);

async function cat(cookie: string, name: string, parentId?: string) {
  return (await ctx.call('POST', '/api/categories', { cookie, body: { name, kind: 'expense', parentId } })).json.id as string;
}

describe('orçamento v2', () => {
  it('conta só gastos reais, soma subcategorias na categoria de topo e fala em português simples', async () => {
    const u = await ctx.newUser('b1@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 1000_00 });
    const meta = await mk(u.cookie, { name: 'Viagem', kind: 'goal', targetCents: 500_00, targetOn: '2030-01-01' });
    const food = await cat(u.cookie, 'Comida X');
    const sub = await cat(u.cookie, 'Mercado X', food);
    expect((await ctx.call('PUT', `/api/v2/budget/${food}`, { cookie: u.cookie, body: { limitCents: 100_00 } })).status).toBe(200);
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: conta, occurredOn: today(), amountCents: -60_00, categoryId: sub } });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: conta, occurredOn: today(), amountCents: -30_00, categoryId: food } });
    await ctx.call('POST', '/api/v2/transfers', { cookie: u.cookie, body: { fromAccountId: conta, toAccountId: meta, amountCents: 200_00, occurredOn: today() } });
    const b = (await ctx.call('GET', `/api/v2/budget?month=${month}`, { cookie: u.cookie })).json;
    const c = b.categories.find((x: any) => x.categoryId === food);
    expect(c.spentCents).toBe(90_00);
    expect(c.status).toBe('warning');
    expect(c.message).toContain('Atenção');
    expect(b.spentCents).toBe(90_00); // a transferência para a meta não é gasto
    expect(b.daily.message).toContain('Hoje você');
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: conta, occurredOn: today(), amountCents: -20_00, categoryId: food } });
    const over = (await ctx.call('GET', `/api/v2/budget?month=${month}`, { cookie: u.cookie })).json.categories.find((x: any) => x.categoryId === food);
    expect(over.status).toBe('over');
    expect(over.message).toBe('Passou R$ 10,00 do limite.');
  });

  it('limite só em categoria de gasto de topo; remover limite funciona', async () => {
    const u = await ctx.newUser('b2@example.com');
    const top = await cat(u.cookie, 'Lazer X');
    const sub = await cat(u.cookie, 'Cinema X', top);
    expect((await ctx.call('PUT', `/api/v2/budget/${sub}`, { cookie: u.cookie, body: { limitCents: 10_00 } })).status).toBe(404);
    await ctx.call('PUT', `/api/v2/budget/${top}`, { cookie: u.cookie, body: { limitCents: 10_00 } });
    await ctx.call('PUT', `/api/v2/budget/${top}`, { cookie: u.cookie, body: { limitCents: 20_00 } });
    let b = (await ctx.call('GET', `/api/v2/budget?month=${month}`, { cookie: u.cookie })).json;
    expect(b.totalLimitCents).toBe(20_00);
    expect((await ctx.call('DELETE', `/api/v2/budget/${top}`, { cookie: u.cookie })).status).toBe(204);
    b = (await ctx.call('GET', `/api/v2/budget?month=${month}`, { cookie: u.cookie })).json;
    expect(b.totalLimitCents).toBe(0);
    expect(b.summary).toContain('Defina um limite');
  });
});

describe('metas v2', () => {
  it('guardar e retirar movem dinheiro entre contas e calculam quanto guardar por mês', async () => {
    const u = await ctx.newUser('g1@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 1000_00 });
    const meta = await mk(u.cookie, { name: 'Viagem', kind: 'goal', targetCents: 600_00, targetOn: '2099-12-01' });
    const r = await ctx.call('POST', `/api/v2/goals/${meta}/save`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 150_00 } });
    expect(r.status).toBe(201);
    const g = (await ctx.call('GET', '/api/v2/goals', { cookie: u.cookie })).json;
    const item = g.items[0];
    expect(item.savedCents).toBe(150_00);
    expect(item.percent).toBe(25);
    expect(item.remainingCents).toBe(450_00);
    expect(item.status).toBe('on_track');
    expect(g.summary).toContain('guarde');
    const accs = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(accs.find((a: any) => a.id === conta).balanceCents).toBe(850_00);
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(850_00);
    expect((await ctx.call('POST', `/api/v2/goals/${meta}/withdraw`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 999_00 } })).status).toBe(409);
    expect((await ctx.call('POST', `/api/v2/goals/${meta}/withdraw`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 50_00 } })).status).toBe(201);
    expect((await ctx.call('GET', '/api/v2/goals', { cookie: u.cookie })).json.items[0].savedCents).toBe(100_00);
  });

  it('meta alcançada e meta com prazo vencido recebem mensagens claras', async () => {
    const u = await ctx.newUser('g2@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 1000_00 });
    const feita = await mk(u.cookie, { name: 'Curso', kind: 'goal', targetCents: 100_00, targetOn: '2099-01-01' });
    const velha = await mk(u.cookie, { name: 'Moto', kind: 'goal', targetCents: 900_00, targetOn: '2020-01-01' });
    await ctx.call('POST', `/api/v2/goals/${feita}/save`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 100_00 } });
    const items = (await ctx.call('GET', '/api/v2/goals', { cookie: u.cookie })).json.items;
    expect(items.find((i: any) => i.id === feita)).toMatchObject({ status: 'done', percent: 100, message: 'Meta alcançada! Parabéns.' });
    expect(items.find((i: any) => i.id === velha)).toMatchObject({ status: 'late' });
  });
});

describe('investimentos v2', () => {
  it('aplicar, informar quanto vale hoje e ver o rendimento; resgatar não passa do que tem', async () => {
    const u = await ctx.newUser('i1@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 1000_00 });
    const inv = await mk(u.cookie, { name: 'CDB', kind: 'investment' });
    await ctx.call('POST', `/api/v2/investments/${inv}/deposit`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 500_00 } });
    let r = (await ctx.call('GET', '/api/v2/investments', { cookie: u.cookie })).json;
    expect(r.items[0].message).toContain('Informe quanto vale hoje');
    expect((await ctx.call('POST', `/api/v2/investments/${inv}/value`, { cookie: u.cookie, body: { valueCents: 520_00 } })).json.yieldChangeCents).toBe(20_00);
    r = (await ctx.call('GET', '/api/v2/investments', { cookie: u.cookie })).json;
    expect(r.items[0]).toMatchObject({ valueCents: 520_00, investedCents: 500_00, yieldCents: 20_00, message: 'Rendeu R$ 20,00 até agora.' });
    expect((await ctx.call('POST', `/api/v2/investments/${inv}/withdraw`, { cookie: u.cookie, body: { otherAccountId: conta, amountCents: 9999_00 } })).status).toBe(409);
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(500_00); // o que está investido sai do "dinheiro agora"
  });

  it('não mexe em conta de outro usuário', async () => {
    const a = await ctx.newUser('i2@example.com');
    const b = await ctx.newUser('i3@example.com');
    const inv = await mk(a.cookie, { name: 'CDB', kind: 'investment' });
    const conta = await mk(b.cookie, { name: 'Conta', kind: 'checking', openingCents: 100_00 });
    expect((await ctx.call('POST', `/api/v2/investments/${inv}/deposit`, { cookie: b.cookie, body: { otherAccountId: conta, amountCents: 10_00 } })).status).toBe(404);
  });
});
