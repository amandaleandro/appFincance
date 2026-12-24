import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makePdf } from './pdf-fixture.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.app.close();
});

const ofx = (...rows: { id: string; date: string; amount: string; memo?: string }[]) =>
  `<OFX><BANKTRANLIST>${rows.map((r) => `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${r.date}120000<TRNAMT>${r.amount}<FITID>${r.id}<MEMO>${r.memo ?? 'mov'}</STMTTRN>`).join('')}</BANKTRANLIST></OFX>`;
const mk = async (cookie: string, body: object) => (await ctx.call('POST', '/api/v2/accounts', { cookie, body })).json.id as string;
const preview = (cookie: string, accountId: string, content: string) => ctx.call('POST', '/api/v2/imports/preview', { cookie, body: { accountId, content } });
const confirm = (cookie: string, accountId: string, content: string, extra: object = {}) => ctx.call('POST', '/api/v2/imports/confirm', { cookie, body: { accountId, content, ...extra } });
const list = async (cookie: string) => (await ctx.call('GET', '/api/v2/entries?month=2026-12', { cookie })).json.items as any[];

describe('importação v2', () => {
  it('prévia não grava; confirmar importa; reimportar o mesmo arquivo não duplica', async () => {
    const u = await ctx.newUser('i1@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const file = ofx({ id: 'A1', date: '20261210', amount: '-45.90', memo: 'Mercado' }, { id: 'A2', date: '20261211', amount: '150.00', memo: 'Pix recebido' });
    const pv = await preview(u.cookie, a, file);
    expect(pv.json.counts.new).toBe(2);
    expect(pv.json.message).toBe('Encontrei 2 movimentações: 2 novas, 0 já importadas.');
    expect(await list(u.cookie)).toHaveLength(0);
    const c = await confirm(u.cookie, a, file);
    expect(c.json.imported).toBe(2);
    expect((await list(u.cookie)).map((e) => e.amountCents).sort((x, y) => x - y)).toEqual([-45_90, 150_00]);
    const again = await confirm(u.cookie, a, file);
    expect(again.json).toMatchObject({ imported: 0, duplicates: 2 });
    expect(await list(u.cookie)).toHaveLength(2);
  });

  it('junta com o lançamento digitado (mesmo valor, até 3 dias) em vez de duplicar', async () => {
    const u = await ctx.newUser('i2@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: a, occurredOn: '2026-12-09', amountCents: -45_90, description: 'mercado manual' } });
    const file = ofx({ id: 'B1', date: '20261210', amount: '-45.90', memo: 'MERCADO LTDA' });
    expect((await preview(u.cookie, a, file)).json.items[0].status).toBe('match');
    expect((await confirm(u.cookie, a, file)).json.reconciled).toBe(1);
    const items = await list(u.cookie);
    expect(items).toHaveLength(1);
    expect(items[0].description).toBe('mercado manual');
  });

  it('dá baixa na conta a pagar quando o valor e a data batem', async () => {
    const u = await ctx.newUser('i3@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const id = (await ctx.call('POST', '/api/v2/bills', { cookie: u.cookie, body: { name: 'Aluguel', direction: 'pay', schedule: { mode: 'equal', totalCents: 90000, count: 1, firstDueOn: '2026-12-10' } } })).json.id;
    const file = ofx({ id: 'C1', date: '20261212', amount: '-900.00', memo: 'PIX imobiliaria' });
    const pv = await preview(u.cookie, a, file);
    expect(pv.json.items[0]).toMatchObject({ status: 'bill', label: 'Parece a conta "Aluguel" (1/1). Vou marcar como paga.' });
    expect((await confirm(u.cookie, a, file)).json.billsPaid).toBe(1);
    expect((await ctx.call('GET', `/api/v2/bills/${id}`, { cookie: u.cookie })).json.parts[0].status).toBe('paid');
    expect(await list(u.cookie)).toHaveLength(1);
  });

  it('aplicação vira transferência para o investimento, sem contar como gasto', async () => {
    const u = await ctx.newUser('i4@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking', openingCents: 1000_00 });
    const inv = await mk(u.cookie, { name: 'CDB', kind: 'investment' });
    const file = ofx({ id: 'D1', date: '20261212', amount: '-200.00', memo: 'APLICACAO CDB' });
    const pv = await preview(u.cookie, a, file);
    expect(pv.json.items[0].invest).toMatchObject({ kind: 'deposit', suggestedId: inv });
    expect((await confirm(u.cookie, a, file, { targets: { D1: inv } })).json.moved).toBe(1);
    const accs = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(accs.find((x: any) => x.id === a).balanceCents).toBe(800_00);
    expect(accs.find((x: any) => x.id === inv).balanceCents).toBe(200_00);
    const month = new Date().toISOString().slice(0, 7);
    void month;
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(800_00);
  });

  it('pode usar o saldo do extrato e ignorar linhas; o alvo precisa ser investimento ou meta', async () => {
    const u = await ctx.newUser('i5@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const other = await mk(u.cookie, { name: 'Outra', kind: 'checking' });
    const file = ofx({ id: 'E1', date: '20261212', amount: '-10.00' }, { id: 'E2', date: '20261212', amount: '-20.00' });
    expect((await confirm(u.cookie, a, file, { targets: { E1: other } })).status).toBe(422);
    const r = await confirm(u.cookie, a, file, { overrides: { E2: 'skip' } });
    expect(r.json).toMatchObject({ imported: 1, skipped: 1 });
  });

  it('PDF também funciona e outro usuário não consegue importar na sua conta', async () => {
    const u = await ctx.newUser('i6@example.com');
    const o = await ctx.newUser('i7@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const pdf = makePdf(['19/12/2026 Pagamento Mercado 1234567890 R$ -45,90 R$ 954,10']);
    expect((await confirm(u.cookie, a, pdf)).json.imported).toBe(1);
    expect((await preview(o.cookie, a, pdf)).status).toBe(404);
  });
});

const ofxBal = (bal: string, on: string, ...rows: { id: string; date: string; amount: string; memo?: string }[]) =>
  ofx(...rows).replace('</BANKTRANLIST>', `</BANKTRANLIST><LEDGERBAL><BALAMT>${bal}<DTASOF>${on}120000</LEDGERBAL>`);

describe('saldo da conta ao importar (Nubank e Mercado Pago)', () => {
  it('extrato de um período só: o saldo do app passa a ser o saldo do banco, mesmo sem saldo inicial', async () => {
    const u = await ctx.newUser('s1@example.com');
    const a = await mk(u.cookie, { name: 'Nubank', kind: 'checking' }); // saldo inicial zero
    const file = ofxBal('1234.56', '20261215', { id: 'S1', date: '20261210', amount: '-45.90' }, { id: 'S2', date: '20261211', amount: '150.00' });
    const pv = await preview(u.cookie, a, file);
    expect(pv.json.balanceCheck).toMatchObject({ statementCents: 1234_56, on: '2026-12-15' });
    await confirm(u.cookie, a, file);
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items[0].balanceCents).toBe(1234_56);
  });

  it('o saldo é acertado na data do extrato e não estraga lançamentos mais novos', async () => {
    const u = await ctx.newUser('s2@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: a, occurredOn: '2026-12-20', amountCents: -100_00, description: 'depois do extrato' } });
    await confirm(u.cookie, a, ofxBal('500.00', '20261215', { id: 'T1', date: '20261210', amount: '-10.00' }));
    // saldo em 15/12 = 500; depois saiu 100 em 20/12 → 400 hoje
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items[0].balanceCents).toBe(400_00);
  });

  it('extrato sem saldo (CSV): usa o saldo digitado pela pessoa', async () => {
    const u = await ctx.newUser('s3@example.com');
    const a = await mk(u.cookie, { name: 'Nubank', kind: 'checking' });
    const csv = 'Data,Valor,Identificador,Descrição\n10/12/2026,-45.90,id-1,Mercado\n11/12/2026,150.00,id-2,Pix recebido';
    const pv = await preview(u.cookie, a, csv);
    expect(pv.json.balanceCheck.message).toContain('não informa o saldo');
    await confirm(u.cookie, a, csv, { typedBalanceCents: 777_00 });
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items[0].balanceCents).toBe(777_00);
  });

  it('Pix entre as próprias contas não vira gasto nem ganho, mas entra no saldo de cada conta', async () => {
    const u = await ctx.newUser('s4@example.com');
    await ctx.call('PATCH', '/api/me', { cookie: u.cookie, body: { displayName: 'Amanda Silva' } });
    const nu = await mk(u.cookie, { name: 'Nubank', kind: 'checking', openingCents: 1000_00 });
    const mp = await mk(u.cookie, { name: 'Mercado Pago', kind: 'checking', openingCents: 0 });
    const r1 = await confirm(u.cookie, nu, ofx({ id: 'P1', date: '20261210', amount: '-300.00', memo: 'Pix enviado Amanda Silva' }), { setBalance: false });
    const r2 = await confirm(u.cookie, mp, ofx({ id: 'P2', date: '20261210', amount: '300.00', memo: 'Pix recebido Amanda Silva' }), { setBalance: false });
    expect(r1.json.ownTransfers).toBe(1);
    expect(r2.json.ownTransfers).toBe(1);
    const accs = (await ctx.call('GET', '/api/v2/accounts', { cookie: u.cookie })).json.items;
    expect(accs.find((x: any) => x.id === nu).balanceCents).toBe(700_00);
    expect(accs.find((x: any) => x.id === mp).balanceCents).toBe(300_00);
    expect((await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.totalCents).toBe(1000_00); // o total não muda
    const month = (await ctx.call('GET', '/api/v2/dashboard', { cookie: u.cookie })).json.month;
    expect(month.incomeCents + month.expenseCents).toBe(0);
  });
});

describe('repetidos v2', () => {
  it('acha, mostra e junta o digitado com o do extrato; "novo" mantém os dois', async () => {
    const u = await ctx.newUser('d1@example.com');
    const a = await mk(u.cookie, { name: 'Conta', kind: 'checking' });
    const file = ofx({ id: 'F1', date: '20261210', amount: '-30.00', memo: 'PADARIA' });
    await confirm(u.cookie, a, file);
    await ctx.call('POST', '/api/v2/entries', { cookie: u.cookie, body: { accountId: a, occurredOn: '2026-12-10', amountCents: -30_00, description: 'pao', categoryId: null } });
    const dup = (await ctx.call('GET', '/api/v2/duplicates', { cookie: u.cookie })).json.items;
    expect(dup).toHaveLength(1);
    expect(dup[0]).toMatchObject({ manualDescription: 'pao', statementDescription: 'PADARIA' });
    expect((await ctx.call('POST', '/api/v2/duplicates/auto', { cookie: u.cookie })).json.removed).toBe(1);
    expect(await list(u.cookie)).toHaveLength(1);
  });
});
