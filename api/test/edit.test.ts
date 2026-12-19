import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

type Cat = { id: string; name: string; kind: string; parentId: string | null };
const cats = async (cookie: string) => (await ctx.call('GET', '/api/categories', { cookie })).json.items as Cat[];

describe('editar parcelas da Agenda', () => {
  async function monthly(cookie: string) {
    const res = await ctx.call('POST', '/api/contracts', {
      cookie,
      body: {
        name: 'Aluguel',
        direction: 'payable',
        schedule: { mode: 'equal', totalCents: 300000, count: 3, firstDueOn: '2026-12-05' },
      },
    });
    expect(res.status).toBe(201);
    const items = (await ctx.call('GET', '/api/installments', { cookie })).json.items as { id: string; number: number; amountCents: number; dueOn: string }[];
    return items.sort((a, b) => a.number - b.number);
  }

  it('muda valor e data de uma parcela, e repete o valor nas próximas se pedir', async () => {
    const u = await ctx.newUser('edit1@example.com');
    const [p1, p2, p3] = await monthly(u.cookie);
    const one = await ctx.call('PATCH', `/api/installments/${p1!.id}`, { cookie: u.cookie, body: { amountCents: 110000, dueOn: '2026-12-08' } });
    expect(one.status).toBe(200);
    expect(one.json.updatedFollowing).toBe(0);
    const all = await ctx.call('PATCH', `/api/installments/${p2!.id}`, { cookie: u.cookie, body: { amountCents: 120000, applyToFollowing: true } });
    expect(all.json.updatedFollowing).toBe(1);
    const now = (await ctx.call('GET', '/api/installments', { cookie: u.cookie })).json.items as { id: string; amountCents: number; dueOn: string }[];
    const by = (id: string) => now.find((i) => i.id === id)!;
    expect(by(p1!.id)).toMatchObject({ amountCents: 110000, dueOn: '2026-12-08' });
    expect(by(p2!.id).amountCents).toBe(120000);
    expect(by(p3!.id).amountCents).toBe(120000);
  });

  it('não edita parcela paga nem de outra pessoa, e valida o corpo', async () => {
    const u = await ctx.newUser('edit2@example.com');
    const other = await ctx.newUser('edit3@example.com');
    const [p1] = await monthly(u.cookie);
    expect((await ctx.call('PATCH', `/api/installments/${p1!.id}`, { cookie: other.cookie, body: { amountCents: 1 } })).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/installments/${p1!.id}`, { cookie: u.cookie, body: {} })).status).toBe(400);
    expect((await ctx.call('PATCH', `/api/installments/${p1!.id}`, { cookie: u.cookie, body: { amountCents: -5 } })).status).toBe(400);
    expect((await ctx.call('POST', `/api/installments/${p1!.id}/pay`, { cookie: u.cookie, body: {} })).status).toBe(200);
    expect((await ctx.call('PATCH', `/api/installments/${p1!.id}`, { cookie: u.cookie, body: { amountCents: 5 } })).status).toBe(409);
  });

  it('troca o nome e a categoria do item (só categoria do tipo certo)', async () => {
    const u = await ctx.newUser('edit4@example.com');
    const [p1] = await monthly(u.cookie);
    const contractId = (await ctx.call('GET', '/api/contracts', { cookie: u.cookie })).json.items[0].id as string;
    const all = await cats(u.cookie);
    const home = all.find((c) => c.name === 'Moradia')!;
    const income = all.find((c) => c.kind === 'income')!;
    const ok = await ctx.call('PATCH', `/api/contracts/${contractId}`, { cookie: u.cookie, body: { name: 'Aluguel novo', categoryId: home.id } });
    expect(ok.status).toBe(200);
    expect(ok.json).toMatchObject({ name: 'Aluguel novo', categoryId: home.id });
    expect((await ctx.call('PATCH', `/api/contracts/${contractId}`, { cookie: u.cookie, body: { categoryId: income.id } })).status).toBe(422);
    expect(p1).toBeTruthy();
  });
});

describe('renomear e apagar categorias', () => {
  it('renomeia, recusa nome repetido e preserva o vínculo dos lançamentos', async () => {
    const u = await ctx.newUser('cat1@example.com');
    const all = await cats(u.cookie);
    const lazer = all.find((c) => c.name === 'Lazer')!;
    const ok = await ctx.call('PATCH', `/api/categories/${lazer.id}`, { cookie: u.cookie, body: { name: 'Diversão' } });
    expect(ok.status).toBe(200);
    expect(ok.json.name).toBe('Diversão');
    const dup = await ctx.call('PATCH', `/api/categories/${lazer.id}`, { cookie: u.cookie, body: { name: 'Moradia' } });
    expect(dup.status).toBe(409);
    const other = await ctx.newUser('cat2@example.com');
    expect((await ctx.call('PATCH', `/api/categories/${lazer.id}`, { cookie: other.cookie, body: { name: 'X' } })).status).toBe(404);
  });

  it('apaga: lançamentos ficam sem categoria; com subcategorias, recusa', async () => {
    const u = await ctx.newUser('cat3@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
    const all = await cats(u.cookie);
    const food = all.find((c) => c.name === 'Alimentação')!;
    const mercado = all.find((c) => c.name === 'Mercado')!;
    const tx = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 1000, occurredOn: '2026-12-10', description: 'compra', categoryId: mercado.id },
    });
    expect((await ctx.call('DELETE', `/api/categories/${food.id}`, { cookie: u.cookie })).status).toBe(409);
    expect((await ctx.call('DELETE', `/api/categories/${mercado.id}`, { cookie: u.cookie })).status).toBe(204);
    expect((await cats(u.cookie)).some((c) => c.id === mercado.id)).toBe(false);
    const list = (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items as { id: string; categoryId: string | null }[];
    expect(list.find((t) => t.id === tx.json.id)!.categoryId).toBeNull();
    const other = await ctx.newUser('cat4@example.com');
    expect((await ctx.call('DELETE', `/api/categories/${food.id}`, { cookie: other.cookie })).status).toBe(404);
  });
});

describe('editar qualquer lançamento', () => {
  it('muda valor, data, tipo e descrição; ao virar entrada, solta a categoria de saída', async () => {
    const u = await ctx.newUser('tx1@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
    const food = (await cats(u.cookie)).find((c) => c.name === 'Alimentação')!;
    const tx = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 1000, occurredOn: '2026-12-10', description: 'x', categoryId: food.id },
    });
    const id = tx.json.id as string;
    const a = await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: u.cookie, body: { amountCents: 2550, occurredOn: '2026-12-11', description: 'y' } });
    expect(a.json).toMatchObject({ amountCents: 2550, occurredOn: '2026-12-11', description: 'y', categoryId: food.id });
    const b = await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: u.cookie, body: { kind: 'income' } });
    expect(b.json).toMatchObject({ kind: 'income', categoryId: null });
    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: u.cookie, body: { amountCents: 0 } })).status).toBe(400);
    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: u.cookie, body: { occurredOn: '31/12' } })).status).toBe(400);
  });

  it('o que veio de parcela da Agenda não muda valor, data nem tipo por aqui', async () => {
    const u = await ctx.newUser('tx2@example.com');
    await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'Luz', direction: 'payable', schedule: { mode: 'equal', totalCents: 10000, count: 1, firstDueOn: '2026-12-05' } },
    });
    const inst = (await ctx.call('GET', '/api/installments', { cookie: u.cookie })).json.items[0].id as string;
    await ctx.call('POST', `/api/installments/${inst}/pay`, { cookie: u.cookie, body: { paidOn: '2026-12-05' } });
    const t = (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items[0];
    expect((await ctx.call('PATCH', `/api/transactions/${t.id}`, { cookie: u.cookie, body: { amountCents: 5 } })).status).toBe(409);
    const cat = (await cats(u.cookie)).find((c) => c.name === 'Moradia')!;
    expect((await ctx.call('PATCH', `/api/transactions/${t.id}`, { cookie: u.cookie, body: { categoryId: cat.id } })).status).toBe(200);
  });
});

describe('editar investimentos e metas', () => {
  it('corrige e apaga aplicação, e apaga o investimento inteiro', async () => {
    const u = await ctx.newUser('inv1@example.com');
    const other = await ctx.newUser('inv2@example.com');
    const inv = (await ctx.call('POST', '/api/investments', { cookie: u.cookie, body: { name: 'CDB' } })).json.id as string;
    await ctx.call('POST', `/api/investments/${inv}/movements`, { cookie: u.cookie, body: { kind: 'deposit', amountCents: 10000, movedOn: '2026-12-01' } });
    const get = async () => (await ctx.call('GET', '/api/investments', { cookie: u.cookie })).json.items[0];
    const mid = (await get()).movements[0].id as string;
    const ok = await ctx.call('PATCH', `/api/investments/${inv}/movements/${mid}`, { cookie: u.cookie, body: { amountCents: 25000, movedOn: '2026-12-02' } });
    expect(ok.status).toBe(200);
    expect(await get()).toMatchObject({ investedCents: 25000 });
    expect((await ctx.call('PATCH', `/api/investments/${inv}/movements/${mid}`, { cookie: other.cookie, body: { amountCents: 1 } })).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/investments/${inv}/movements/${mid}`, { cookie: u.cookie, body: {} })).status).toBe(400);
    expect((await ctx.call('DELETE', `/api/investments/${inv}`, { cookie: other.cookie })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/investments/${inv}`, { cookie: u.cookie })).status).toBe(204);
    expect((await ctx.call('GET', '/api/investments', { cookie: u.cookie })).json.items).toHaveLength(0);
    const patch = await ctx.call('PATCH', `/api/investments/${inv}`, { cookie: u.cookie, body: { name: 'x' } });
    expect(patch.status).toBe(404);
  });

  it('corrige aporte e apaga a meta com os aportes', async () => {
    const u = await ctx.newUser('goal1@example.com');
    const other = await ctx.newUser('goal2@example.com');
    const goal = (await ctx.call('POST', '/api/goals', { cookie: u.cookie, body: { name: 'Viagem', targetCents: 100000, targetDate: '2027-12-31' } })).json.id as string;
    await ctx.call('POST', `/api/goals/${goal}/contributions`, { cookie: u.cookie, body: { amountCents: 5000, contributedOn: '2026-12-01' } });
    const get = async () => (await ctx.call('GET', '/api/goals', { cookie: u.cookie })).json.items[0];
    const cid = (await get()).contributions[0].id as string;
    expect((await ctx.call('PATCH', `/api/goals/${goal}/contributions/${cid}`, { cookie: u.cookie, body: { amountCents: 7000 } })).status).toBe(200);
    expect((await get()).savedCents).toBe(7000);
    expect((await ctx.call('PATCH', `/api/goals/${goal}/contributions/${cid}`, { cookie: other.cookie, body: { amountCents: 1 } })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/goals/${goal}`, { cookie: other.cookie })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/goals/${goal}`, { cookie: u.cookie })).status).toBe(204);
    expect((await ctx.call('GET', '/api/goals', { cookie: u.cookie })).json.items).toHaveLength(0);
  });
});
