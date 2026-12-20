import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const ofx = `<OFX><BANKTRANLIST>
<STMTTRN><TRNTYPE>OTHER<DTPOSTED>20261210120000<TRNAMT>-45.90<FITID>d1<MEMO>Compra no debito PADARIA DO ZE LTDA</STMTTRN>
<STMTTRN><TRNTYPE>OTHER<DTPOSTED>20261211120000<TRNAMT>-30.00<FITID>d2<MEMO>Pix enviado Joao</STMTTRN>
</BANKTRANLIST></OFX>`;

describe('Notas depois do extrato', () => {
  it('reconhece o que já veio do extrato mesmo com texto diferente', async () => {
    const u = await ctx.newUser('dup1@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    const imp = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: {} } });
    expect(imp.json.imported).toBe(2);

    const text = '10/12 padaria 45,90\n11/12 joao 30,00\n12/12 almoço 20,00';
    const prev = await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text } });
    expect(prev.json.items.map((i: { duplicate: boolean }) => i.duplicate)).toEqual([true, true, false]);
    const done = await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text } });
    expect(done.json.imported).toBe(1);
    expect(done.json.duplicates).toBe(2);
  });

  it('dois gastos iguais no mesmo dia continuam valendo se o extrato só tem um', async () => {
    const u = await ctx.newUser('dup2@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: {} } });
    const text = '10/12 padaria 45,90\n10/12 outra padaria 45,90';
    const prev = await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text } });
    expect(prev.json.items.map((i: { duplicate: boolean }) => i.duplicate)).toEqual([true, false]);
  });
});

describe('limpar repetidos que já entraram', () => {
  it('lista e remove o lançamento manual que repete o do extrato, sem tocar no resto', async () => {
    const u = await ctx.newUser('dup3@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: {} } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 4590, occurredOn: '2026-12-10', description: 'padaria' } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 999, occurredOn: '2026-12-10', description: 'outra coisa' } });

    const list = (await ctx.call('GET', '/api/duplicates', { cookie: u.cookie })).json.items as { dropId: string; manualDescription: string }[];
    expect(list).toHaveLength(1);
    expect(list[0]!.manualDescription).toBe('padaria');

    const merged = await ctx.call('POST', '/api/duplicates/merge', { cookie: u.cookie, body: { ids: [list[0]!.dropId] } });
    expect(merged.json.removed).toBe(1);
    expect((await ctx.call('GET', '/api/duplicates', { cookie: u.cookie })).json.items).toHaveLength(0);
    const all = (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items as unknown[];
    expect(all).toHaveLength(3); // 2 do extrato + "outra coisa"
    // pedir para remover algo que não é repetido não faz nada
    const again = await ctx.call('POST', '/api/duplicates/merge', { cookie: u.cookie, body: { ids: [list[0]!.dropId] } });
    expect(again.json.removed).toBe(0);
  });
});

describe('arrumar sozinho', () => {
  it('o app limpa os repetidos sem ninguém escolher nada', async () => {
    const u = await ctx.newUser('dup4@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: {} } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 4590, occurredOn: '2026-12-10', description: 'padaria' } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 3000, occurredOn: '2026-12-11', description: 'joão' } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 777, occurredOn: '2026-12-11', description: 'só meu' } });

    const auto = await ctx.call('POST', '/api/duplicates/auto', { cookie: u.cookie, body: {} });
    expect(auto.json.removed).toBe(2);
    expect((await ctx.call('POST', '/api/duplicates/auto', { cookie: u.cookie, body: {} })).json.removed).toBe(0);
    const left = (await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items as { description: string }[];
    expect(left.map((t) => t.description).sort()).toEqual(['Compra no debito PADARIA DO ZE LTDA', 'Pix enviado Joao', 'só meu'].sort());
  });

  it('respeita quando a pessoa disse que não é o mesmo lançamento', async () => {
    const u = await ctx.newUser('dup5@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 4590, occurredOn: '2026-12-10', description: 'padaria' } });
    const imp = await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: { d1: 'new' } } });
    expect(imp.json.merged).toBe(0);
    expect((await ctx.call('POST', '/api/duplicates/auto', { cookie: u.cookie, body: {} })).json.removed).toBe(0);
    expect(((await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: u.cookie })).json.items as unknown[]).length).toBe(3);
  });

  it('ao confirmar o Notas, limpa o que já estava repetido', async () => {
    const u = await ctx.newUser('dup6@example.com');
    const w = (await ctx.call('GET', '/api/wallets', { cookie: u.cookie })).json.items.find((x: { kind: string }) => x.kind === 'personal').id as string;
    await ctx.call('POST', '/api/imports/confirm', { cookie: u.cookie, body: { walletId: w, content: ofx, overrides: {} } });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: w, kind: 'expense', amountCents: 4590, occurredOn: '2026-12-10', description: 'padaria' } });
    const done = await ctx.call('POST', '/api/notes/confirm', { cookie: u.cookie, body: { text: '15/12 teste 1,00' } });
    expect(done.json.merged).toBe(1);
  });
});
