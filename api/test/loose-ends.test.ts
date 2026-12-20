import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { suggestCategory } from '../src/lib/categorize.js';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
let today: string;
beforeAll(async () => {
  ctx = await setup();
  today = todayIn(ctx.config.TIMEZONE);
});
afterAll(async () => {
  await ctx.close();
});

type Acc = { id: string; name: string; balanceCents: number };
const accounts = async (cookie: string) => (await ctx.call('GET', '/api/accounts', { cookie })).json as { items: Acc[]; totalCents: number };

describe('categorias', () => {
  it('Carrefour é mercado, mas pagamento do cartão Carrefour não', () => {
    expect(suggestCategory('Carrefour Hiper 123', 'expense')).toEqual(['Alimentação', 'Mercado']);
    expect(suggestCategory('Pagamento Carrefour pcu', 'expense')).toBeNull();
  });
});

describe('conta em Notas e investimentos', () => {
  it('lança as notas na conta escolhida', async () => {
    const u = await ctx.newUser('le1@example.com');
    const mp = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'Mercado Pago', balanceCents: 0 } })).json.id as string;
    const text = `05/12 mercado 80,00`;
    const done = await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text, walletId: mp } });
    expect(done.status).toBe(200);
    const a = await accounts(u.cookie);
    expect(a.items.find((x) => x.id === mp)!.balanceCents).toBe(-8000);
    expect(a.items.find((x) => x.id !== mp)!.balanceCents).toBe(0);
    expect((await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text, walletId: '00000000-0000-4000-8000-000000000000' } })).status).toBe(404);
  });

  it('aplicação e resgate mexem na conta escolhida; sem conta, na padrão', async () => {
    const u = await ctx.newUser('le2@example.com');
    const mp = (await ctx.call('POST', '/api/accounts', { cookie: u.cookie, body: { name: 'MP', balanceCents: 100000 } })).json.id as string;
    const inv = (await ctx.call('POST', '/api/investments', { cookie: u.cookie, body: { name: 'CDB' } })).json.id as string;
    expect((await ctx.call('POST', `/api/investments/${inv}/movements`, { cookie: u.cookie, body: { kind: 'deposit', amountCents: 30000, movedOn: today, walletId: mp } })).status).toBe(201);
    expect((await ctx.call('POST', `/api/investments/${inv}/movements`, { cookie: u.cookie, body: { kind: 'deposit', amountCents: 5000, movedOn: today } })).status).toBe(201);
    const a = await accounts(u.cookie);
    expect(a.items.find((x) => x.id === mp)!.balanceCents).toBe(70000);
    expect(a.items.find((x) => x.id !== mp)!.balanceCents).toBe(-5000);
    const list = (await ctx.call('GET', '/api/investments', { cookie: u.cookie })).json;
    expect(list.items[0].movements).toHaveLength(2);
  });

  it('mostra mais de 10 aportes no histórico', async () => {
    const u = await ctx.newUser('le3@example.com');
    const g = (await ctx.call('POST', '/api/goals', { cookie: u.cookie, body: { name: 'Viagem', targetCents: 1000000, targetDate: `${Number(today.slice(0, 4)) + 1}-12-01` } })).json.id as string;
    for (let i = 0; i < 12; i++) await ctx.call('POST', `/api/goals/${g}/contributions`, { cookie: u.cookie, body: { amountCents: 100 + i, contributedOn: today } });
    const goals = (await ctx.call('GET', '/api/goals', { cookie: u.cookie })).json;
    expect(goals.items[0].contributions).toHaveLength(12);
  });
});
