import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const ofx = (...rows: { id: string; date: string; amount: string; memo: string }[]) =>
  `<OFX><BANKTRANLIST>${rows
    .map((r) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${r.date}120000<TRNAMT>${r.amount}<FITID>${r.id}<MEMO>${r.memo}</STMTTRN>`)
    .join('')}</BANKTRANLIST></OFX>`;

async function ids(cookie: string) {
  const w = (await ctx.call('GET', '/api/wallets', { cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
  const cats = (await ctx.call('GET', '/api/categories', { cookie })).json.items as { id: string; name: string; kind: string }[];
  return { w, edu: cats.find((c) => c.name === 'Educação')!.id, cats };
}

describe('regras de categoria aprendidas', () => {
  it('aprende de um lançamento categorizado e aplica na próxima importação', async () => {
    const u = await ctx.newUser('rules1@example.com');
    const { w, edu } = await ids(u.cookie);
    const tx = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 5000, occurredOn: '2026-12-10', description: 'Pix enviado Ana Carla Souza 98765', categoryId: edu },
    });
    const rule = await ctx.call('POST', '/api/category-rules', { cookie: u.cookie, body: { transactionId: tx.json.id } });
    expect(rule.status).toBe(201);
    expect(rule.json.pattern).toBe('pix enviado ana carla souza');
    // repetir não duplica
    await ctx.call('POST', '/api/category-rules', { cookie: u.cookie, body: { transactionId: tx.json.id } });
    expect((await ctx.call('GET', '/api/category-rules', { cookie: u.cookie })).json.items).toHaveLength(1);

    const file = ofx(
      { id: 'r1', date: '20261218', amount: '-80.00', memo: 'Pix enviado Ana Carla Souza 11223' },
      { id: 'r2', date: '20261218', amount: '-20.00', memo: 'Pix enviado Outra Pessoa 3321' },
    );
    const pv = await ctx.call('POST', '/api/imports/preview', { cookie: u.cookie, body: { walletId: w, content: file } });
    expect(pv.status).toBe(200);
    const items = pv.json.items as { memo: string; category: string | null }[];
    expect(items.find((i) => i.memo.includes('Ana Carla'))?.category).toBe('Educação');
    expect(items.find((i) => i.memo.includes('Outra'))?.category).toBeNull();
  });

  it('pode apagar a regra, e uma pessoa não vê nem apaga a de outra', async () => {
    const a = await ctx.newUser('rules2@example.com');
    const b = await ctx.newUser('rules3@example.com');
    const { w, edu } = await ids(a.cookie);
    const tx = await ctx.call('POST', '/api/transactions', {
      cookie: a.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 100, occurredOn: '2026-12-10', description: 'Escola Alfa mensalidade', categoryId: edu },
    });
    const rule = await ctx.call('POST', '/api/category-rules', { cookie: a.cookie, body: { transactionId: tx.json.id } });
    expect((await ctx.call('GET', '/api/category-rules', { cookie: b.cookie })).json.items).toHaveLength(0);
    expect((await ctx.call('DELETE', `/api/category-rules/${rule.json.id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/category-rules/${rule.json.id}`, { cookie: a.cookie })).status).toBe(204);
    expect((await ctx.call('GET', '/api/category-rules', { cookie: a.cookie })).json.items).toHaveLength(0);
  });

  it('recusa quando não há categoria ou a descrição é curta demais', async () => {
    const u = await ctx.newUser('rules4@example.com');
    const { w, edu } = await ids(u.cookie);
    const noCat = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 100, occurredOn: '2026-12-10', description: 'Padaria Sol' },
    });
    expect((await ctx.call('POST', '/api/category-rules', { cookie: u.cookie, body: { transactionId: noCat.json.id } })).status).toBe(422);
    const short = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: w, kind: 'expense', amountCents: 100, occurredOn: '2026-12-10', description: '123', categoryId: edu },
    });
    expect((await ctx.call('POST', '/api/category-rules', { cookie: u.cookie, body: { transactionId: short.json.id } })).status).toBe(422);
  });
});
