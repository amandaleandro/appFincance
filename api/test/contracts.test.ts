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

const equal = (totalCents: number, count: number, firstDueOn = '2099-01-31') => ({
  mode: 'equal' as const,
  totalCents,
  count,
  firstDueOn,
});

async function create(cookie: string, body: Record<string, unknown>) {
  const res = await ctx.call('POST', '/api/contracts', { cookie, body });
  expect(res.status).toBe(201);
  return res.json.id as string;
}
const detail = async (cookie: string, id: string) => (await ctx.call('GET', `/api/contracts/${id}`, { cookie })).json;
async function txs(cookie: string, month: string) {
  return (await ctx.call('GET', `/api/transactions?month=${month}`, { cookie })).json.items as {
    id: string;
    kind: string;
    amountCents: number;
    source: string;
  }[];
}

describe('contratos e parcelas', () => {
  it('divide em parcelas iguais, mensais, com a soma exata', async () => {
    const u = await ctx.newUser('c1@example.com');
    const id = await create(u.cookie, { name: 'Atlética UFU', direction: 'receivable', schedule: equal(10000, 3) });
    const d = await detail(u.cookie, id);
    expect(d.installments.map((i: { amountCents: number }) => i.amountCents)).toEqual([3334, 3333, 3333]);
    expect(d.installments.map((i: { dueOn: string }) => i.dueOn)).toEqual(['2099-01-31', '2099-02-28', '2099-03-31']);
  });

  it('aceita parcelas personalizadas e as ordena por data', async () => {
    const u = await ctx.newUser('c2@example.com');
    const id = await create(u.cookie, {
      name: 'Evento',
      direction: 'receivable',
      schedule: {
        mode: 'custom',
        items: [
          { dueOn: '2099-05-10', amountCents: 20000 },
          { dueOn: '2099-03-01', amountCents: 50000 },
        ],
      },
    });
    const d = await detail(u.cookie, id);
    expect(d.installments.map((i: { dueOn: string; number: number }) => [i.number, i.dueOn])).toEqual([
      [1, '2099-03-01'],
      [2, '2099-05-10'],
    ]);
  });

  it('recusa entrada inválida', async () => {
    const u = await ctx.newUser('c3@example.com');
    const post = (body: Record<string, unknown>) => ctx.call('POST', '/api/contracts', { cookie: u.cookie, body });
    // centavos demais para as parcelas: sairia parcela zero
    expect((await post({ name: 'X', direction: 'receivable', schedule: equal(2, 5) })).status).toBe(400);
    expect((await post({ name: '', direction: 'receivable', schedule: equal(1000, 2) })).status).toBe(400);
    expect((await post({ name: 'X', direction: 'sideways', schedule: equal(1000, 2) })).status).toBe(400);
    expect((await post({ name: 'X', direction: 'payable', schedule: equal(1000, 61) })).status).toBe(400);
    expect((await post({ name: 'X', direction: 'payable', schedule: equal(1000, 2, '2099-02-30') })).status).toBe(400);
  });

  it('pagar uma parcela a receber cria receita na carteira Negócio, uma única vez', async () => {
    const u = await ctx.newUser('c4@example.com');
    const id = await create(u.cookie, { name: 'Atlética', direction: 'receivable', schedule: equal(30000, 3) });
    const [first] = (await detail(u.cookie, id)).installments;
    const pay = () =>
      ctx.call('POST', `/api/installments/${first.id}/pay`, { cookie: u.cookie, body: { paidOn: '2026-12-10' } });
    expect((await pay()).status).toBe(200);
    expect((await pay()).status).toBe(200); // repetir não duplica
    const month = await txs(u.cookie, '2026-12');
    const mine = month.filter((t) => t.source === 'installment');
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ kind: 'income', amountCents: 10000 });

    const business = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find(
      (w: { kind: string }) => w.kind === 'business',
    );
    const walletTx = (await ctx.call('GET', `/api/transactions?month=2026-12&walletId=${business.id}`, { cookie: u.cookie })).json;
    expect(walletTx.items).toHaveLength(1);
  });

  it('parcela a pagar vira despesa, e o lançamento não pode ser apagado à mão', async () => {
    const u = await ctx.newUser('c5@example.com');
    const id = await create(u.cookie, { name: 'Aluguel quadra', direction: 'payable', schedule: equal(5000, 1) });
    const [inst] = (await detail(u.cookie, id)).installments;
    await ctx.call('POST', `/api/installments/${inst.id}/pay`, { cookie: u.cookie, body: { paidOn: '2026-12-11' } });
    const [t] = (await txs(u.cookie, '2026-12')).filter((x) => x.source === 'installment');
    expect(t).toMatchObject({ kind: 'expense', amountCents: 5000 });
    const del = await ctx.call('DELETE', `/api/transactions/${t!.id}`, { cookie: u.cookie });
    expect(del.status).toBe(409);
    expect(del.json.error).toBe('installment_transaction');
  });

  it('encerra o contrato quando a última parcela pendente é paga ou cancelada', async () => {
    const u = await ctx.newUser('c6@example.com');
    const id = await create(u.cookie, { name: 'Dois meses', direction: 'receivable', schedule: equal(2000, 2) });
    const [a, b] = (await detail(u.cookie, id)).installments;
    await ctx.call('POST', `/api/installments/${a.id}/pay`, { cookie: u.cookie, body: {} });
    expect((await detail(u.cookie, id)).contract.status).toBe('active');
    await ctx.call('POST', `/api/installments/${b.id}/cancel`, { cookie: u.cookie, body: {} });
    expect((await detail(u.cookie, id)).contract.status).toBe('closed');
  });

  it('cancelar o contrato cancela só o que está pendente e trava novas ações', async () => {
    const u = await ctx.newUser('c7@example.com');
    const id = await create(u.cookie, { name: 'Cancelável', direction: 'receivable', schedule: equal(3000, 3) });
    const [a, b] = (await detail(u.cookie, id)).installments;
    await ctx.call('POST', `/api/installments/${a.id}/pay`, { cookie: u.cookie, body: {} });
    const res = await ctx.call('PATCH', `/api/contracts/${id}`, { cookie: u.cookie, body: { status: 'canceled' } });
    expect(res.status).toBe(200);
    const d = await detail(u.cookie, id);
    expect(d.installments.map((i: { status: string }) => i.status)).toEqual(['paid', 'canceled', 'canceled']);
    const payCanceled = await ctx.call('POST', `/api/installments/${b.id}/pay`, { cookie: u.cookie, body: {} });
    expect(payCanceled.status).toBe(409);
    const cancelPaid = await ctx.call('POST', `/api/installments/${a.id}/cancel`, { cookie: u.cookie, body: {} });
    expect(cancelPaid.status).toBe(409);
    const reopen = await ctx.call('PATCH', `/api/contracts/${id}`, { cookie: u.cookie, body: { status: 'active' } });
    expect(reopen.status).toBe(409);
  });

  it('lista com totais, atraso derivado e projeção de 6 meses', async () => {
    const u = await ctx.newUser('c8@example.com');
    await create(u.cookie, {
      name: 'Com atraso',
      direction: 'receivable',
      schedule: { mode: 'custom', items: [{ dueOn: '2020-01-10', amountCents: 7000 }, { dueOn: '2099-01-10', amountCents: 3000 }] },
    });
    const res = await ctx.call('GET', '/api/contracts', { cookie: u.cookie });
    expect(res.status).toBe(200);
    const [c] = res.json.items;
    expect(c).toMatchObject({ totalCents: 10000, paidCents: 0, pendingCents: 10000, overdueCount: 1, totalCount: 2 });
    expect(res.json.projection).toHaveLength(6);
    expect(res.json.overdue).toEqual({ inCents: 7000, outCents: 0 });
    const d = await detail(u.cookie, c.id);
    expect(d.installments[0].status).toBe('overdue');
  });
});

describe('isolamento dos contratos', () => {
  it('outro usuário não vê, nem paga, nem altera', async () => {
    const a = await ctx.newUser('iso-a@example.com');
    const b = await ctx.newUser('iso-b@example.com');
    const id = await create(a.cookie, { name: 'Do A', direction: 'receivable', schedule: equal(1000, 1) });
    const [inst] = (await detail(a.cookie, id)).installments;

    expect((await ctx.call('GET', `/api/contracts/${id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await ctx.call('GET', '/api/contracts', { cookie: b.cookie })).json.items).toHaveLength(0);
    expect((await ctx.call('POST', `/api/installments/${inst.id}/pay`, { cookie: b.cookie, body: {} })).status).toBe(404);
    expect((await ctx.call('POST', `/api/installments/${inst.id}/cancel`, { cookie: b.cookie, body: {} })).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/contracts/${id}`, { cookie: b.cookie, body: { name: 'invadido' } })).status).toBe(404);
    expect((await detail(a.cookie, id)).contract.name).toBe('Do A');
  });

  it('não paga para a carteira de outro usuário', async () => {
    const a = await ctx.newUser('iso-c@example.com');
    const b = await ctx.newUser('iso-d@example.com');
    const walletB = (await ctx.call('GET', '/api/wallets', { cookie: b.cookie })).json.items[0].id;
    const id = await create(a.cookie, { name: 'X', direction: 'receivable', schedule: equal(1000, 1) });
    const [inst] = (await detail(a.cookie, id)).installments;
    const res = await ctx.call('POST', `/api/installments/${inst.id}/pay`, { cookie: a.cookie, body: { walletId: walletB } });
    expect(res.status).toBe(404);
    expect((await detail(a.cookie, id)).installments[0].status).toBe('pending');
  });

  it('exige sessão e Origin', async () => {
    expect((await ctx.call('GET', '/api/contracts')).status).toBe(401);
    const u = await ctx.newUser('iso-e@example.com');
    const res = await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      origin: null,
      body: { name: 'X', direction: 'payable', schedule: equal(1000, 1) },
    });
    expect(res.status).toBe(403);
  });

  it('lista as parcelas em aberto em ordem, marca atrasadas e separa por usuário', async () => {
    const a = await ctx.newUser('open-a@example.com');
    const b = await ctx.newUser('open-b@example.com');
    await create(a.cookie, { name: 'Atrasada', direction: 'receivable', schedule: equal(5000, 1, '2020-01-10') });
    await create(a.cookie, { name: 'Futura', direction: 'payable', schedule: equal(9000, 3, '2099-01-05') });
    const cancelled = await create(a.cookie, { name: 'Cancelado', direction: 'payable', schedule: equal(1000, 1, '2099-02-01') });
    await ctx.call('PATCH', `/api/contracts/${cancelled}`, { cookie: a.cookie, body: { status: 'canceled' } });
    await create(b.cookie, { name: 'Do outro', direction: 'receivable', schedule: equal(7000, 1, '2099-03-01') });

    const r = (await ctx.call('GET', '/api/installments', { cookie: a.cookie })).json;
    expect(r.items.map((i: { name: string; number: number }) => `${i.name}#${i.number}`)).toEqual([
      'Atrasada#1',
      'Futura#1',
      'Futura#2',
      'Futura#3',
    ]);
    expect(r.items[0]).toMatchObject({ overdue: true, direction: 'receivable', totalCount: 1 });
    expect(r.items[1]).toMatchObject({ overdue: false, totalCount: 3, amountCents: 3000 });
    expect(r.totals).toMatchObject({ receivableCents: 5000, payableCents: 9000, overdueCount: 1, overdueReceivableCents: 5000 });
    expect((await ctx.call('GET', '/api/installments')).status).toBe(401);
  });
});
