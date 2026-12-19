import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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

const TEXT = '05/12/2026 Mercado 89,90\nRecebi 300 da Bia\n10/12/2026 Uber 22\numa observação';

describe('colar do Notas', () => {
  it('mostra a prévia sem gravar, importa e não duplica ao colar de novo', async () => {
    const u = await ctx.newUser('notes1@example.com');
    const pv = await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text: TEXT } });
    expect(pv.status).toBe(200);
    expect(pv.json.total).toBe(3);
    expect(pv.json.ignored).toEqual([{ line: 4, text: 'uma observação' }]);
    expect(pv.json.items[0]).toMatchObject({ date: '2026-12-05', kind: 'expense', amountCents: 8990, category: 'Alimentação › Mercado' });
    expect(pv.json.items[1]).toMatchObject({ date: today, kind: 'income', amountCents: 30000 });
    expect((await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items).toHaveLength(0);

    const ok = await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text: TEXT, skip: [3] } });
    expect(ok.json).toMatchObject({ imported: 2, duplicates: 0, skipped: 1 });
    const again = await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text: TEXT } });
    expect(again.json).toMatchObject({ imported: 1, duplicates: 2 });
    const all = (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items as { description: string; categoryId: string | null }[];
    expect(all.length).toBeGreaterThanOrEqual(3);
    expect(all.find((t) => t.description === 'Mercado')?.categoryId).toBeTruthy();
  });

  it('linhas iguais no mesmo texto valem as duas, e outra pessoa não é afetada', async () => {
    const a = await ctx.newUser('notes2@example.com');
    const b = await ctx.newUser('notes3@example.com');
    const text = '01/12/2026 Café 8\n01/12/2026 Café 8';
    expect((await ctx.call('POST', '/api/notes/confirm', { cookie: a.cookie, body: { text } })).json.imported).toBe(2);
    expect((await ctx.call('POST', '/api/notes/confirm', { cookie: b.cookie, body: { text } })).json.imported).toBe(2);
  });

  it('valida o corpo e exige login', async () => {
    const u = await ctx.newUser('notes4@example.com');
    expect((await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text: '' } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/notes/preview', { body: { text: 'x 1' } })).status).toBe(401);
    expect((await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text: 'a'.repeat(40_000) } })).status).toBe(400);
  });
});
