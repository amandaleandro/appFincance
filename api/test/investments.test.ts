import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const create = async (cookie: string, name = 'CDB Nubank', kind?: string) => {
  const res = await ctx.call('POST', '/api/investments', { cookie, body: { name, kind } });
  expect(res.status).toBe(201);
  return res.json.id as string;
};
const move = (cookie: string, id: string, kind: 'deposit' | 'withdrawal', amountCents: number) =>
  ctx.call('POST', `/api/investments/${id}/movements`, { cookie, body: { kind, amountCents } });
const list = async (cookie: string) => (await ctx.call('GET', '/api/investments', { cookie })).json;

describe('investimentos', () => {
  it('soma aportes e resgates; sem valor hoje não inventa rendimento', async () => {
    const u = await ctx.newUser('i1@example.com');
    const id = await create(u.cookie, 'Caixinha', 'Renda fixa');
    await move(u.cookie, id, 'deposit', 100000);
    await move(u.cookie, id, 'deposit', 50000);
    await move(u.cookie, id, 'withdrawal', 30000);
    const { items, total } = await list(u.cookie);
    expect(items[0]).toMatchObject({ investedCents: 120000, valueCents: 120000, yieldCents: null, kind: 'Renda fixa' });
    expect(total).toEqual({ investedCents: 120000, valueCents: 120000 });
  });

  it('com o valor hoje informado, o rendimento é a diferença (pode ser negativo)', async () => {
    const u = await ctx.newUser('i2@example.com');
    const id = await create(u.cookie);
    await move(u.cookie, id, 'deposit', 100000);
    await ctx.call('PATCH', `/api/investments/${id}`, { cookie: u.cookie, body: { currentCents: 103500 } });
    let item = (await list(u.cookie)).items[0];
    expect(item).toMatchObject({ valueCents: 103500, yieldCents: 3500 });
    expect(item.currentOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await ctx.call('PATCH', `/api/investments/${id}`, { cookie: u.cookie, body: { currentCents: 90000 } });
    item = (await list(u.cookie)).items[0];
    expect(item.yieldCents).toBe(-10000);
    await ctx.call('PATCH', `/api/investments/${id}`, { cookie: u.cookie, body: { currentCents: 0 } });
    expect((await list(u.cookie)).items[0]).toMatchObject({ valueCents: 0, yieldCents: -100000 });
  });

  it('arquivado sai do total e não recebe movimento', async () => {
    const u = await ctx.newUser('i3@example.com');
    const a = await create(u.cookie, 'A');
    const b = await create(u.cookie, 'B');
    await move(u.cookie, a, 'deposit', 1000);
    await move(u.cookie, b, 'deposit', 2000);
    await ctx.call('PATCH', `/api/investments/${a}`, { cookie: u.cookie, body: { status: 'archived' } });
    expect((await list(u.cookie)).total).toEqual({ investedCents: 2000, valueCents: 2000 });
    const res = await move(u.cookie, a, 'deposit', 500);
    expect(res.status).toBe(409);
  });

  it('desfaz um movimento lançado errado', async () => {
    const u = await ctx.newUser('i4@example.com');
    const id = await create(u.cookie);
    const m = (await move(u.cookie, id, 'deposit', 5000)).json.id;
    expect((await ctx.call('DELETE', `/api/investments/${id}/movements/${m}`, { cookie: u.cookie })).status).toBe(204);
    expect((await list(u.cookie)).items[0].investedCents).toBe(0);
    expect((await ctx.call('DELETE', `/api/investments/${id}/movements/${m}`, { cookie: u.cookie })).status).toBe(404);
  });

  it('recusa valor zero ou tipo inválido, e exige sessão e Origin', async () => {
    const u = await ctx.newUser('i5@example.com');
    const id = await create(u.cookie);
    expect((await move(u.cookie, id, 'deposit', 0)).status).toBe(400);
    expect((await ctx.call('POST', `/api/investments/${id}/movements`, { cookie: u.cookie, body: { kind: 'x', amountCents: 1 } })).status).toBe(400);
    expect((await ctx.call('GET', '/api/investments')).status).toBe(401);
    expect((await ctx.call('POST', '/api/investments', { cookie: u.cookie, origin: null, body: { name: 'X' } })).status).toBe(403);
  });

  it('outro usuário não vê, não movimenta e não altera', async () => {
    const a = await ctx.newUser('i6a@example.com');
    const b = await ctx.newUser('i6b@example.com');
    const id = await create(a.cookie, 'Do A');
    const m = (await move(a.cookie, id, 'deposit', 1000)).json.id;
    expect((await list(b.cookie)).items).toHaveLength(0);
    expect((await move(b.cookie, id, 'deposit', 1)).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/investments/${id}`, { cookie: b.cookie, body: { name: 'invadido' } })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/investments/${id}/movements/${m}`, { cookie: b.cookie })).status).toBe(404);
    expect((await list(a.cookie)).items[0]).toMatchObject({ name: 'Do A', investedCents: 1000 });
  });
});
