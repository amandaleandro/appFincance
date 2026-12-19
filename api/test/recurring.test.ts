import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const monthsBack = (today: string, n: number, day: number) => {
  const [y, m] = today.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 - n, day));
  return d.toISOString().slice(0, 10);
};

describe('sugestão de recorrentes', () => {
  it('sugere o que se repete em 3 meses, ignora o que já está na Agenda e o que oscila', async () => {
    const u = await ctx.newUser('rec1@example.com');
    const today = todayIn(ctx.config.TIMEZONE);
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items[0].id as string;
    const add = (description: string, cents: number, n: number) =>
      ctx.call('POST', '/api/transactions', {
        cookie: u.cookie,
        body: { walletId: w, kind: 'expense', amountCents: cents, description, occurredOn: monthsBack(today, n, 5) },
      });
    for (const n of [0, 1, 2]) await add(`Netflix ${n}`, 3990, n);
    for (const n of [0, 1, 2]) await add('Academia', 12000, n);
    for (const n of [0, 1, 2]) await add('Mercado', [5000, 31000, 900][n]!, n);
    for (const n of [4, 5, 6]) await add('Curso antigo', 9000, n);

    await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'Academia', direction: 'payable', schedule: { mode: 'equal', totalCents: 12000, count: 1, firstDueOn: today } },
    });

    const r = await ctx.call('GET', '/api/recurring-suggestions', { cookie: u.cookie });
    expect(r.status).toBe(200);
    const names = (r.json.items as { name: string }[]).map((i) => i.name);
    expect(names).toEqual(['Netflix 0']);
    expect(r.json.items[0]).toMatchObject({ amountCents: 3990, months: 3, kind: 'expense' });
  });

  it('exige login', async () => {
    expect((await ctx.call('GET', '/api/recurring-suggestions')).status).toBe(401);
  });
});
