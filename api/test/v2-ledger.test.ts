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

describe('livro-razão v2', () => {
  it('saldo = saldo inicial + movimentações, e o painel soma só conta corrente e dinheiro', async () => {
    const u = await ctx.newUser('v2a@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 100_00 });
    const vale = await mk(u.cookie, { name: 'Vale', kind: 'benefit', openingCents: 50_00 });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: conta, occurredOn: '2026-12-10', amountCents: 300_00, description: 'Aula' } });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: conta, occurredOn: '2026-12-11', amountCents: -40_00, description: 'Mercado' } });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: vale, occurredOn: '2026-12-11', amountCents: -10_00 } });
    const list = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(list.find((a: any) => a.id === conta).balanceCents).toBe(360_00);
    expect(list.find((a: any) => a.id === vale).balanceCents).toBe(40_00);
    const dash = (await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json;
    expect(dash.totalCents).toBe(360_00);
  });

  it('transferência move dinheiro sem contar como entrada nem saída, e apagar uma perna apaga as duas', async () => {
    const u = await ctx.newUser('v2b@example.com');
    const a = await mk(u.cookie, { name: 'A', kind: 'checking', openingCents: 200_00 });
    const b = await mk(u.cookie, { name: 'B', kind: 'cash' });
    const t = await ctx.call('POST', '/api/v2/transfers', { cookie: u.cookie, body: { fromAccountId: a, toAccountId: b, amountCents: 50_00, occurredOn: '2026-12-12' } });
    expect(t.status).toBe(201);
    let list = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(list.find((x: any) => x.id === a).balanceCents).toBe(150_00);
    expect(list.find((x: any) => x.id === b).balanceCents).toBe(50_00);
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(200_00);
    const items = (await ctx.call('GET', '/api/v2/entries?month=2026-12', { cookie: u.cookie })).json.items;
    expect(items).toHaveLength(2);
    await ctx.call('DELETE', `/api/v2/entries/${items[0].id}`, { cookie: u.cookie });
    expect((await ctx.call('GET', '/api/v2/entries?month=2026-12', { cookie: u.cookie })).json.items).toHaveLength(0);
  });

  it('acertar saldo cria a diferença sem reescrever o histórico', async () => {
    const u = await ctx.newUser('v2c@example.com');
    const a = await mk(u.cookie, { name: 'A', kind: 'checking', openingCents: 100_00 });
    const r = await ctx.call('POST', `/api/v2/accounts/${a}/adjust`, { cookie: u.cookie, body: { balanceCents: 130_00 } });
    expect(r.json.adjustedCents).toBe(30_00);
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items[0].balanceCents).toBe(130_00);
  });

  it('conta com movimentações não pode ser apagada; vazia pode', async () => {
    const u = await ctx.newUser('v2d@example.com');
    const a = await mk(u.cookie, { name: 'A', kind: 'checking' });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: a, occurredOn: '2026-12-01', amountCents: 10_00 } });
    expect((await ctx.call('DELETE', `/api/v2/accounts/${a}`, { cookie: u.cookie })).status).toBe(409);
    const b = await mk(u.cookie, { name: 'B', kind: 'cash' });
    expect((await ctx.call('DELETE', `/api/v2/accounts/${b}`, { cookie: u.cookie })).status).toBe(200);
  });

  it('cartão exige dias; meta é a única com alvo; valor zero é recusado', async () => {
    const u = await ctx.newUser('v2e@example.com');
    expect((await ctx.call('POST', '/api/v2/accounts', { cookie: u.cookie, body: { name: 'Cartão', kind: 'card' } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/v2/accounts', { cookie: u.cookie, body: { name: 'C', kind: 'checking', targetCents: 100 } })).status).toBe(400);
    const g = await mk(u.cookie, { name: 'Viagem', kind: 'goal', targetCents: 5000_00, targetOn: '2027-12-01' });
    expect((await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: g, occurredOn: '2026-12-01', amountCents: 0 } })).status).toBe(400);
  });

  it('um usuário não enxerga nem mexe nas contas de outro (RLS)', async () => {
    const a = await ctx.newUser('v2f@example.com');
    const b = await ctx.newUser('v2g@example.com');
    const acc = await mk(a.cookie, { name: 'Minha', kind: 'checking' });
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: b.cookie })).json.items).toHaveLength(0);
    expect((await ctx.call('POST', '/api/v2/entries', { cookie: b.cookie, body: { accountId: acc, occurredOn: '2026-12-01', amountCents: 1_00 } })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/v2/accounts/${acc}`, { cookie: b.cookie })).status).toBe(404);
  });

  it('exige sessão e origem', async () => {
    expect((await ctx.call('GET', '/api/v2/accounts')).status).toBe(401);
    const u = await ctx.newUser('v2h@example.com');
    expect((await ctx.call('POST', '/api/v2/accounts', { cookie: u.cookie, origin: 'https://evil.example', body: { name: 'x', kind: 'cash' } })).status).toBe(403);
  });
});
