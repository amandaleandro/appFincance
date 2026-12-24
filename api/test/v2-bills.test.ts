import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.app.close();
});

const today = todayIn('America/Sao_Paulo');
const mk = async (cookie: string, body: object) => (await ctx.call('POST', '/api/v2/accounts', { cookie, body })).json.id as string;
const bill = async (cookie: string, body: object) => (await ctx.call('POST', '/api/v2/bills', { cookie, body })).json.id as string;

describe('contas a pagar e a receber (v2)', () => {
  it('divide em parcelas iguais e mostra "vence em…" e "atrasou…" em português', async () => {
    const u = await ctx.newUser('p1@example.com');
    await bill(u.cookie, { name: 'Celular', direction: 'pay', schedule: { mode: 'equal', totalCents: 1000_00, count: 4, firstDueOn: addDays(today, -2) } });
    const open = (await ctx.call('GET', '/api/v2/bills/open', { cookie: u.cookie })).json;
    expect(open.items).toHaveLength(4);
    expect(open.items.reduce((s: number, i: any) => s + i.amountCents, 0)).toBe(1000_00);
    expect(open.items[0]).toMatchObject({ overdue: true, when: 'atrasou 2 dias', number: 1, totalCount: 4 });
    expect(open.summary).toBe('Atenção: 1 conta atrasada.');
    expect(open.totals.latePayCents).toBe(250_00);
  });

  it('pagar cria a saída na conta, é idempotente e desfazer volta tudo', async () => {
    const u = await ctx.newUser('p2@example.com');
    const conta = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 500_00 });
    const id = await bill(u.cookie, { name: 'Aluguel', direction: 'pay', schedule: { mode: 'equal', totalCents: 300_00, count: 1, firstDueOn: addDays(today, 3) } });
    const partId = (await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: u.cookie })).json.parts[0].id;
    expect((await ctx.call('POST', `/api/v2/bill-parts/${partId}/pay`, { cookie: u.cookie, body: {} })).status).toBe(200);
    await ctx.call('POST', `/api/v2/bill-parts/${partId}/pay`, { cookie: u.cookie, body: {} });
    let accs = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(accs.find((a: any) => a.id === conta).balanceCents).toBe(200_00); // só uma saída
    expect((await ctx.call('GET', '/api/v2/bills', { cookie: u.cookie })).json.items[0].status).toBe('done');
    expect((await ctx.call('POST', `/api/v2/bill-parts/${partId}/undo`, { cookie: u.cookie })).status).toBe(200);
    accs = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(accs.find((a: any) => a.id === conta).balanceCents).toBe(500_00);
    expect((await ctx.call('GET', '/api/v2/bills', { cookie: u.cookie })).json.items[0].status).toBe('active');
  });

  it('receber entra na conta; com duas contas correntes pede para escolher', async () => {
    const u = await ctx.newUser('p3@example.com');
    const a = await mk(u.cookie, { name: 'A', kind: 'checking' });
    await mk(u.cookie, { name: 'B', kind: 'checking' });
    const id = await bill(u.cookie, { name: 'Mensalidade', who: 'Marina', direction: 'receive', schedule: { mode: 'custom', items: [{ dueOn: today, amountCents: 250_00 }] } });
    const partId = (await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: u.cookie })).json.parts[0].id;
    expect((await ctx.call('POST', `/api/v2/bill-parts/${partId}/pay`, { cookie: u.cookie, body: {} })).status).toBe(409);
    expect((await ctx.call('POST', `/api/v2/bill-parts/${partId}/pay`, { cookie: u.cookie, body: { accountId: a } })).status).toBe(200);
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(250_00);
  });

  it('reajuste: mudar o valor e repetir nas próximas; cancelar mantém o que já foi pago', async () => {
    const u = await ctx.newUser('p4@example.com');
    await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const id = await bill(u.cookie, { name: 'Aluguel', direction: 'pay', schedule: { mode: 'equal', totalCents: 300_00, count: 3, firstDueOn: addDays(today, 5) } });
    const parts = (await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: u.cookie })).json.parts;
    const r = await ctx.call('PATCH', `/api/v2/bill-parts/${parts[0].id}`, { cookie: u.cookie, body: { amountCents: 120_00, repeatOnNext: true } });
    expect(r.json.changedNext).toBe(2);
    await ctx.call('POST', `/api/v2/bill-parts/${parts[0].id}/pay`, { cookie: u.cookie, body: {} });
    await ctx.call('PATCH', `/api/v2/bills/${id}`, { cookie: u.cookie, body: { status: 'canceled' } });
    const after = (await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: u.cookie })).json.parts;
    expect(after.map((p: any) => p.status)).toEqual(['paid', 'canceled', 'canceled']);
    expect((await ctx.call('PATCH', `/api/v2/bill-parts/${parts[0].id}`, { cookie: u.cookie, body: { amountCents: 1_00 } })).status).toBe(409);
  });

  it('valida entrada e isola usuários', async () => {
    const a = await ctx.newUser('p5@example.com');
    const b = await ctx.newUser('p6@example.com');
    expect((await ctx.call('POST', '/api/v2/bills', { cookie: a.cookie, body: { name: 'x', direction: 'pay', schedule: { mode: 'equal', totalCents: 2, count: 5, firstDueOn: today } } })).status).toBe(400);
    const id = await bill(a.cookie, { name: 'Secreto', direction: 'pay', schedule: { mode: 'equal', totalCents: 100_00, count: 1, firstDueOn: today } });
    expect((await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await ctx.call('GET', '/api/v2/bills/open', { cookie: b.cookie })).json.items).toHaveLength(0);
  });
});
