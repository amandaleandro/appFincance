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
const wallet = async (cookie: string) =>
  (await ctx.call('GET', '/api/wallets', { cookie })).json.items.find((w: { kind: string }) => w.kind === 'personal').id as string;
const list = async (cookie: string) =>
  (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie })).json.items as { description: string }[];
const preview = (cookie: string, walletId: string, content: string) => ctx.call('POST', '/api/imports/preview', { cookie, body: { walletId, content } });
const confirm = (cookie: string, walletId: string, content: string) =>
  ctx.call('POST', '/api/imports/confirm', { cookie, body: { walletId, content, overrides: {} } });

describe('aplicações e resgates do extrato', () => {
    it('vão para o investimento, não contam como gasto, e não duplicam ao reimportar', async () => {
      const u = await ctx.newUser('inv-imp@example.com');
      const w = await wallet(u.cookie);
      const inv = (await ctx.call('POST', '/api/investments', { cookie: u.cookie, body: { name: 'Caixinha' } })).json.id as string;
      const file = ofx(
        { id: 'i1', date: '20261210', amount: '-80.00', memo: 'Aplicação Caixinha' },
        { id: 'i2', date: '20261212', amount: '30.00', memo: 'Resgate Caixinha' },
        { id: 'i3', date: '20261212', amount: '-12.00', memo: 'Padaria da esquina' },
        { id: 'i4', date: '20261213', amount: '-5.00', memo: 'Reserva de hotel' },
      );
      const pv = await preview(u.cookie, w, file);
      const items = pv.json.items as { memo: string; invest: { kind: string; suggestedId: string | null } | null }[];
      expect(pv.json.counts.invest).toBe(2);
      expect(items[0]!.invest).toEqual({ kind: 'deposit', suggestedId: inv });
      expect(items[1]!.invest).toEqual({ kind: 'withdrawal', suggestedId: inv });
      expect(items[2]!.invest).toBeNull();
      expect(items[3]!.invest).toBeNull();

      const ok = await ctx.call('POST', '/api/imports/confirm', {
        cookie: u.cookie,
        body: { walletId: w, content: file, overrides: {}, investments: { i1: inv, i2: inv } },
      });
      expect(ok.json).toMatchObject({ imported: 2, invested: 2 });
      expect((await list(u.cookie)).map((t) => t.description).sort()).toEqual(['Padaria da esquina', 'Reserva de hotel']);
      const got = (await ctx.call('GET', '/api/investments', { cookie: u.cookie })).json.items[0];
      expect(got.investedCents).toBe(5000);

      const again = await ctx.call('POST', '/api/imports/confirm', {
        cookie: u.cookie,
        body: { walletId: w, content: file, overrides: {}, investments: { i1: inv, i2: inv } },
      });
      expect(again.json).toMatchObject({ imported: 0, invested: 0, duplicates: 4 });
      expect((await ctx.call('GET', '/api/investments', { cookie: u.cookie })).json.items[0].investedCents).toBe(5000);
    });

    it('sem escolher investimento, segue como lançamento comum; investimento de outra pessoa é recusado', async () => {
      const u = await ctx.newUser('inv-imp2@example.com');
      const other = await ctx.newUser('inv-imp3@example.com');
      const w = await wallet(u.cookie);
      const theirs = (await ctx.call('POST', '/api/investments', { cookie: other.cookie, body: { name: 'X' } })).json.id as string;
      const file = ofx({ id: 'j1', date: '20261210', amount: '-80.00', memo: 'Aplicação RDB' });
      const pv = await preview(u.cookie, w, file);
      expect(pv.json.items[0].invest).toEqual({ kind: 'deposit', suggestedId: null });
      const bad = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: file, overrides: {}, investments: { j1: theirs } } });
      expect(bad.status).toBe(422);
      const plain = await confirm(u.cookie, w, file);
      expect(plain.json).toMatchObject({ imported: 1, invested: 0 });
    });
});
