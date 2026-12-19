import { makePdf } from './pdf-fixture.js';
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

const ofx = (...rows: { id: string; date: string; amount: string; memo?: string }[]) =>
  `<OFX><BANKTRANLIST>${rows
    .map(
      (r) =>
        `<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${r.date}120000<TRNAMT>${r.amount}<FITID>${r.id}<MEMO>${r.memo ?? 'mov'}</STMTTRN>`,
    )
    .join('')}</BANKTRANLIST></OFX>`;

async function wallet(cookie: string, kind: 'business' | 'personal' = 'personal') {
  const res = await ctx.call('GET', '/api/wallets', { cookie });
  return res.json.items.find((w: { kind: string }) => w.kind === kind).id as string;
}
async function addManual(cookie: string, walletId: string, kind: 'income' | 'expense', amountCents: number, occurredOn: string) {
  const res = await ctx.call('POST', '/api/transactions', {
    cookie,
    body: { walletId, kind, amountCents, occurredOn, description: 'manual' },
  });
  expect(res.status).toBe(201);
  return res.json.id as string;
}
async function list(cookie: string, month = '2026-12', walletId?: string) {
  const q = walletId ? `&walletId=${walletId}` : '';
  return (await ctx.call('GET', `/api/transactions?month=${month}${q}`, { cookie })).json.items as {
    id: string;
    kind: string;
    amountCents: number;
    source: string;
    description: string;
    externalId: string | null;
    categoryId: string | null;
  }[];
}
const preview = (cookie: string, walletId: string, content: string) =>
  ctx.call('POST', '/api/imports/preview', { cookie, body: { walletId, content } });
const confirm = (cookie: string, walletId: string, content: string, overrides: Record<string, string> = {}) =>
  ctx.call('POST', '/api/imports/confirm', { cookie, body: { walletId, content, overrides } });

describe('importação de extrato', () => {
  it('aceita extrato em PDF: prévia, importação e reimportação sem duplicar', async () => {
    const u = await ctx.newUser('imp-pdf@example.com');
    const w = await wallet(u.cookie);
    const pdf = makePdf([
      '19/12/2026 Pagamento Mercado 1234567890 R$ -45,90 R$ 954,10',
      '18/12/2026 Pix recebido Maria 1234567891 R$ 150,00 R$ 1.000,00',
    ]);
    const pv = await preview(u.cookie, w, pdf);
    expect(pv.status).toBe(200);
    expect(pv.json.format).toBe('pdf');
    expect(pv.json.counts.new).toBe(2);
    expect(await list(u.cookie)).toHaveLength(0);
    const ok = await confirm(u.cookie, w, pdf);
    expect(ok.json.imported).toBe(2);
    const again = await confirm(u.cookie, w, pdf);
    expect(again.json.imported).toBe(0);
    expect(again.json.duplicates).toBe(2);
    expect(await list(u.cookie)).toHaveLength(2);
    const bad = await preview(u.cookie, w, 'pdf:base64,AAAA');
    expect(bad.status).toBe(400);
  });

  it('a prévia separa novo, duplicado e conciliável, sem gravar nada', async () => {
    const u = await ctx.newUser('imp1@example.com');
    const w = await wallet(u.cookie);
    const manualId = await addManual(u.cookie, w, 'expense', 4590, '2026-12-14');
    const file = ofx(
      { id: 'f1', date: '20261215', amount: '-45.90', memo: 'Mercado' },
      { id: 'f2', date: '20261216', amount: '1500.00', memo: 'Pix' },
    );
    const res = await preview(u.cookie, w, file);
    expect(res.status).toBe(200);
    expect(res.json.counts).toEqual({ new: 1, duplicate: 0, match: 1, bill: 0, own: 0 });
    const f1 = res.json.items.find((i: { fitid: string }) => i.fitid === 'f1');
    expect(f1).toMatchObject({ status: 'match', kind: 'expense', amountCents: 4590 });
    expect(f1.match.id).toBe(manualId);
    expect(await list(u.cookie)).toHaveLength(1); // nada gravado
  });

  it('confirmar concilia o manual, importa o novo e é idempotente', async () => {
    const u = await ctx.newUser('imp2@example.com');
    const w = await wallet(u.cookie);
    await addManual(u.cookie, w, 'expense', 4590, '2026-12-14');
    const file = ofx(
      { id: 'g1', date: '20261215', amount: '-45.90' },
      { id: 'g2', date: '20261216', amount: '1500.00', memo: 'Pix da atlética' },
    );
    const first = await confirm(u.cookie, w, file);
    expect(first.json).toEqual({ imported: 1, reconciled: 1, billsPaid: 0, skipped: 0, transfers: 0, duplicates: 0 });
    const again = await confirm(u.cookie, w, file);
    expect(again.json).toEqual({ imported: 0, reconciled: 0, billsPaid: 0, skipped: 0, transfers: 0, duplicates: 2 });

    const all = await list(u.cookie);
    expect(all).toHaveLength(2); // o manual não foi duplicado
    const imported = all.find((t) => t.source === 'import')!;
    expect(imported).toMatchObject({ kind: 'income', amountCents: 150000, description: 'Pix da atlética' });
    expect(all.find((t) => t.source === 'manual')!.externalId).toBe('stmt:g1');
  });

  it('cada lançamento manual concilia com uma única linha do extrato', async () => {
    const u = await ctx.newUser('imp3@example.com');
    const w = await wallet(u.cookie);
    await addManual(u.cookie, w, 'expense', 1000, '2026-12-10');
    const file = ofx({ id: 'h1', date: '20261210', amount: '-10.00' }, { id: 'h2', date: '20261210', amount: '-10.00' });
    const res = await confirm(u.cookie, w, file);
    expect(res.json).toMatchObject({ imported: 1, reconciled: 1 });
    expect(await list(u.cookie)).toHaveLength(2);
  });

  it('não concilia fora da janela de 3 dias nem com valor ou tipo diferente', async () => {
    const u = await ctx.newUser('imp4@example.com');
    const w = await wallet(u.cookie);
    await addManual(u.cookie, w, 'expense', 1000, '2026-12-01');
    await addManual(u.cookie, w, 'income', 2000, '2026-12-20');
    const file = ofx(
      { id: 'i1', date: '20261205', amount: '-10.00' }, // 4 dias
      { id: 'i2', date: '20261220', amount: '-20.00' }, // tipo diferente
      { id: 'i3', date: '20261220', amount: '20.01' }, // valor diferente
    );
    const res = await preview(u.cookie, w, file);
    expect(res.json.counts).toEqual({ new: 3, duplicate: 0, match: 0, bill: 0, own: 0 });
  });

  it('permite tratar uma conciliação como novo ou pular uma linha', async () => {
    const u = await ctx.newUser('imp5@example.com');
    const w = await wallet(u.cookie);
    await addManual(u.cookie, w, 'expense', 500, '2026-12-05');
    const file = ofx(
      { id: 'j1', date: '20261205', amount: '-5.00' },
      { id: 'j2', date: '20261206', amount: '-7.00' },
    );
    const res = await confirm(u.cookie, w, file, { j1: 'new', j2: 'skip' });
    expect(res.json).toEqual({ imported: 1, reconciled: 0, billsPaid: 0, skipped: 1, transfers: 0, duplicates: 0 });
    expect(await list(u.cookie)).toHaveLength(2);
  });

  it('importar em uma carteira não toca na outra nem na de outro usuário', async () => {
    const a = await ctx.newUser('imp6a@example.com');
    const b = await ctx.newUser('imp6b@example.com');
    const wa = await wallet(a.cookie);
    const wb = await wallet(b.cookie);
    await addManual(b.cookie, wb, 'expense', 3000, '2026-12-05');
    const file = ofx({ id: 'k1', date: '20261205', amount: '-30.00' });

    expect((await preview(a.cookie, wb, file)).status).toBe(404); // carteira alheia
    expect((await confirm(a.cookie, wb, file)).status).toBe(404);
    const res = await confirm(a.cookie, wa, file); // o manual do B não concilia com o A
    expect(res.json).toMatchObject({ imported: 1, reconciled: 0 });
    expect((await list(b.cookie))[0]!.externalId).toBeNull();
    // o mesmo FITID em outra carteira/usuário não é duplicado
    expect((await confirm(b.cookie, wb, file)).json).toMatchObject({ reconciled: 1 });
  });

  it('recusa arquivo inválido, exige sessão e Origin', async () => {
    const u = await ctx.newUser('imp7@example.com');
    const w = await wallet(u.cookie);
    expect((await preview(u.cookie, w, 'isto não é um extrato')).status).toBe(400);
    expect((await preview(u.cookie, w, '<OFX><STMTTRN><DTPOSTED>20261301<TRNAMT>1<FITID>x</STMTTRN></OFX>')).status).toBe(400);
    expect((await ctx.call('POST', '/api/imports/preview', { body: { walletId: w, content: 'x' } })).status).toBe(401);
    const noOrigin = await ctx.call('POST', '/api/imports/confirm', {
      cookie: u.cookie,
      origin: null,
      body: { walletId: w, content: ofx({ id: 'z', date: '20261201', amount: '-1.00' }) },
    });
    expect(noOrigin.status).toBe(403);
    expect(await list(u.cookie, '2026-12')).toHaveLength(0);
  });
});

describe('editar lançamento', () => {
  it('muda a categoria, respeitando o tipo, e só do próprio usuário', async () => {
    const a = await ctx.newUser('edit1@example.com');
    const b = await ctx.newUser('edit2@example.com');
    const w = await wallet(a.cookie);
    const id = await addManual(a.cookie, w, 'expense', 800, '2026-12-02');
    const cats = (await ctx.call('GET', '/api/categories', { cookie: a.cookie })).json.items as {
      id: string;
      name: string;
      kind: string;
    }[];
    const food = cats.find((c) => c.name === 'Alimentação')!;
    const income = cats.find((c) => c.kind === 'income')!;

    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: a.cookie, body: { categoryId: food.id } })).status).toBe(200);
    expect((await list(a.cookie))[0]!.categoryId).toBe(food.id);
    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: a.cookie, body: { categoryId: income.id } })).status).toBe(422);
    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: b.cookie, body: { description: 'invadido' } })).status).toBe(404);
    expect((await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: a.cookie, body: {} })).status).toBe(400);
    // valor não é editável: o campo é ignorado pela validação
    await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: a.cookie, body: { description: 'novo', amountCents: 1 } });
    expect((await list(a.cookie))[0]).toMatchObject({ description: 'novo', amountCents: 800 });
  });
});

describe('conta única: carteira como etiqueta', () => {
  it('reimportar não duplica linhas que ela já moveu para outra carteira', async () => {
    const u = await ctx.newUser('mix1@example.com');
    const personal = await wallet(u.cookie, 'personal');
    const business = await wallet(u.cookie, 'business');
    const file = ofx({ id: 'm1', date: '20261205', amount: '-30.00', memo: 'Mercado' });
    expect((await confirm(u.cookie, personal, file)).json).toMatchObject({ imported: 1 });
    const [t] = await list(u.cookie);
    const move = await ctx.call('PATCH', `/api/transactions/${t!.id}`, { cookie: u.cookie, body: { walletId: business } });
    expect(move.status).toBe(200);
    // o mesmo arquivo, agora apontando para a outra carteira: continua sendo duplicado
    expect((await confirm(u.cookie, personal, file)).json).toEqual({ imported: 0, reconciled: 0, billsPaid: 0, skipped: 0, transfers: 0, duplicates: 1 });
    expect((await confirm(u.cookie, business, file)).json).toMatchObject({ imported: 0, duplicates: 1 });
    expect(await list(u.cookie)).toHaveLength(1);
  });

  it('concilia com lançamento manual de qualquer carteira e mantém a carteira dele', async () => {
    const u = await ctx.newUser('mix2@example.com');
    const personal = await wallet(u.cookie, 'personal');
    const business = await wallet(u.cookie, 'business');
    const manual = await addManual(u.cookie, business, 'income', 150000, '2026-12-15');
    const res = await confirm(u.cookie, personal, ofx({ id: 'm2', date: '20261216', amount: '1500.00' }));
    expect(res.json).toMatchObject({ imported: 0, reconciled: 1 });
    const inBusiness = await list(u.cookie, '2026-12', business);
    expect(inBusiness.map((t) => t.id)).toEqual([manual]);
    expect(await list(u.cookie, '2026-12', personal)).toHaveLength(0);
  });

  it('só move para carteira própria, e não move lançamento de cobrança', async () => {
    const a = await ctx.newUser('mix3a@example.com');
    const b = await ctx.newUser('mix3b@example.com');
    const wa = await wallet(a.cookie, 'personal');
    const wb = await wallet(b.cookie, 'personal');
    const id = await addManual(a.cookie, wa, 'expense', 500, '2026-12-02');
    const other = await ctx.call('PATCH', `/api/transactions/${id}`, { cookie: a.cookie, body: { walletId: wb } });
    expect(other.status).toBe(404);
    expect((await list(a.cookie))[0]).toBeTruthy();

    // lançamento vindo de cobrança paga fica no Negócio
    const student = await ctx.call('POST', '/api/students', {
      cookie: a.cookie,
      body: { name: 'Aluno', planName: 'Mensal', amountCents: 10000, billingDay: 5 },
    });
    expect(student.status).toBe(201);
    await ctx.call('POST', '/api/charges/generate', { cookie: a.cookie, body: { month: '2026-12' } });
    const charge = (await ctx.call('GET', '/api/charges?month=2026-12', { cookie: a.cookie })).json.items[0];
    await ctx.call('POST', `/api/charges/${charge.id}/pay`, { cookie: a.cookie, body: { paidOn: '2026-12-05' } });
    const fromCharge = (await list(a.cookie)).find((t) => t.source === 'charge')!;
    const res = await ctx.call('PATCH', `/api/transactions/${fromCharge.id}`, { cookie: a.cookie, body: { walletId: wa } });
    expect(res.status).toBe(409);
  });

  describe('transferências próprias e categoria automática', () => {
    const rename = (id: string, name: string) => ctx.owner.query('update users set display_name = $1 where id = $2', [name, id]);

    it('Pix entre as próprias contas fica de fora da conta, a menos que ela peça', async () => {
      const u = await ctx.newUser('own1@example.com');
      await rename(u.id, 'Maria Souza Lima');
      const w = await wallet(u.cookie);
      const file = ofx(
        { id: 'o1', date: '20261210', amount: '-50.00', memo: 'Pix enviado Maria Souza Lima' },
        { id: 'o2', date: '20261210', amount: '50.00', memo: 'Pix recebido MARIA SOUZA LIMA' },
        { id: 'o3', date: '20261211', amount: '-10.00', memo: 'Padaria da esquina' },
        { id: 'o4', date: '20261211', amount: '-5.00', memo: 'Pix enviado Maria' },
      );
      const pv = await preview(u.cookie, w, file);
      expect(pv.json.counts.own).toBe(2);
      expect(pv.json.items.map((i: { own: boolean }) => i.own)).toEqual([true, true, false, false]);
      const ok = await confirm(u.cookie, w, file);
      expect(ok.json).toMatchObject({ imported: 2, transfers: 2 });
      expect(await list(u.cookie, '2026-12')).toHaveLength(2);
      const forced = await confirm(u.cookie, w, file, { o1: 'new', o2: 'new' });
      expect(forced.json).toMatchObject({ imported: 2, transfers: 0, duplicates: 2 });
    });

    it('sugere categoria por palavra clara e só quando a pessoa tem a categoria', async () => {
      const u = await ctx.newUser('cat1@example.com');
      const w = await wallet(u.cookie);
      const file = ofx(
        { id: 'c1', date: '20261210', amount: '-30.00', memo: 'Pagamento com Pix SUPERMERCADOS BH' },
        { id: 'c2', date: '20261210', amount: '-20.00', memo: 'Pagamento Mercado Livre' },
        { id: 'c3', date: '20261210', amount: '-12.00', memo: 'Pix enviado Fulano de Tal' },
        { id: 'c4', date: '20261210', amount: '2.84', memo: 'Rendimentos' },
      );
      const pv = await preview(u.cookie, w, file);
      expect(pv.json.items.map((i: { category: string | null }) => i.category)).toEqual([
        'Alimentação › Mercado',
        null,
        null,
        'Outras receitas › Rendimentos',
      ]);
      await confirm(u.cookie, w, file);
      const cats = (await ctx.call('GET', '/api/categories', { cookie: u.cookie })).json.items as { id: string; name: string }[];
      const mercado = cats.find((c) => c.name === 'Mercado')!.id;
      const rows = await list(u.cookie, '2026-12');
      expect(rows.filter((r) => r.categoryId === mercado)).toHaveLength(1);
      expect(rows.filter((r) => r.categoryId === null)).toHaveLength(2);
    });

    it('PDF: o titular do cabeçalho também vale como nome da própria pessoa', async () => {
      const u = await ctx.newUser('own2@example.com');
      const w = await wallet(u.cookie);
      const pdf = makePdf([
        'EXTRATO DE CONTA',
        'Joana Pereira Alves',
        'Data Descricao ID da operacao Valor Saldo',
        '10-12-2026 Pix enviado Joana Pereira Alves 187607182003 R$ -40,00 R$ 960,00',
        '10-12-2026 Pagamento com Pix DROGARIA TESTE 187607182004 R$ -10,00 R$ 950,00',
      ]);
      const pv = await preview(u.cookie, w, pdf);
      expect(pv.status).toBe(200);
      expect(pv.json.items.map((i: { own: boolean }) => i.own)).toEqual([true, false]);
      expect(pv.json.items[1].category).toBe('Saúde › Farmácia');
    });
  });

  describe('contas a pagar', () => {
    const bill = async (cookie: string, name: string, each: number, count: number, first: string, direction = 'payable') => {
      const res = await ctx.call('POST', '/api/contracts', {
        cookie,
        body: { name, direction, schedule: { mode: 'equal', totalCents: each * count, count, firstDueOn: first } },
      });
      expect(res.status).toBe(201);
      return res.json.id as string;
    };
    const installments = async (cookie: string) => (await ctx.call('GET', '/api/installments', { cookie })).json.items as {
      id: string;
      name: string;
      number: number;
      dueOn: string;
    }[];

    it('sugere a baixa só com valor igual e data próxima, sem gravar na prévia', async () => {
      const u = await ctx.newUser('bill1@example.com');
      const w = await wallet(u.cookie);
      await bill(u.cookie, 'Aluguel', 100000, 2, '2026-12-10');
      const file = ofx(
        { id: 'b1', date: '20261212', amount: '-1000.00', memo: 'PIX aluguel' },
        { id: 'b2', date: '20261220', amount: '-1000.00', memo: 'longe do vencimento' },
        { id: 'b3', date: '20261210', amount: '-999.99', memo: 'valor diferente' },
      );
      const res = await preview(u.cookie, w, file);
      const byId = Object.fromEntries(res.json.items.map((i: { fitid: string }) => [i.fitid, i]));
      expect(byId.b1.status).toBe('bill');
      expect(byId.b1.bill).toMatchObject({ name: 'Aluguel', number: 1, totalCount: 2, dueOn: '2026-12-10' });
      expect(byId.b2.status).toBe('new');
      expect(byId.b3.status).toBe('new');
      expect(res.json.counts.bill).toBe(1);
      expect(await installments(u.cookie)).toHaveLength(2); // nada mudou
      expect(await list(u.cookie)).toHaveLength(0);
    });

    it('ao confirmar, baixa a parcela e cria um único lançamento; reimportar não duplica', async () => {
      const u = await ctx.newUser('bill2@example.com');
      const w = await wallet(u.cookie);
      await bill(u.cookie, 'Celular', 15000, 1, '2026-12-22');
      const file = ofx({ id: 'c1', date: '20261221', amount: '-150.00', memo: 'Vivo' });
      const done = await confirm(u.cookie, w, file);
      expect(done.json).toMatchObject({ imported: 0, billsPaid: 1, duplicates: 0 });
      const txs = await list(u.cookie);
      expect(txs).toHaveLength(1);
      expect(txs[0]).toMatchObject({ kind: 'expense', amountCents: 15000, source: 'installment', externalId: 'stmt:c1' });
      expect(await installments(u.cookie)).toHaveLength(0);
      const again = await confirm(u.cookie, w, file);
      expect(again.json).toMatchObject({ imported: 0, billsPaid: 0, duplicates: 1 });
      expect(await list(u.cookie)).toHaveLength(1);
    });

    it('"é outro lançamento" importa como gasto comum e deixa a parcela em aberto', async () => {
      const u = await ctx.newUser('bill3@example.com');
      const w = await wallet(u.cookie);
      await bill(u.cookie, 'Maquininha', 8990, 1, '2026-12-10');
      const file = ofx({ id: 'd1', date: '20261210', amount: '-89.90' });
      const done = await confirm(u.cookie, w, file, { d1: 'new' });
      expect(done.json).toMatchObject({ imported: 1, billsPaid: 0 });
      expect((await list(u.cookie))[0]).toMatchObject({ source: 'import' });
      expect(await installments(u.cookie)).toHaveLength(1);
    });

    it('empate entre contas iguais não sugere nada, e a mesma parcela não casa duas saídas', async () => {
      const u = await ctx.newUser('bill4@example.com');
      const w = await wallet(u.cookie);
      await bill(u.cookie, 'Conta A', 5000, 1, '2026-12-10');
      await bill(u.cookie, 'Conta B', 5000, 1, '2026-12-10');
      const tie = await preview(u.cookie, w, ofx({ id: 'e1', date: '20261210', amount: '-50.00' }));
      expect(tie.json.items[0].status).toBe('new');

      const v = await ctx.newUser('bill5@example.com');
      const wv = await wallet(v.cookie);
      await bill(v.cookie, 'Única', 5000, 1, '2026-12-10');
      const two = await preview(
        v.cookie,
        wv,
        ofx({ id: 'f1', date: '20261210', amount: '-50.00' }, { id: 'f2', date: '20261211', amount: '-50.00' }),
      );
      expect(two.json.items.map((i: { status: string }) => i.status).sort()).toEqual(['bill', 'new']);
    });

    it('saída não casa com valor a receber; canceladas e de outro usuário também são ignoradas', async () => {
      const a = await ctx.newUser('bill6@example.com');
      const b = await ctx.newUser('bill7@example.com');
      const w = await wallet(a.cookie);
      await bill(a.cookie, 'Receber', 7000, 1, '2026-12-10', 'receivable');
      const canc = await bill(a.cookie, 'Cancelada', 7000, 1, '2026-12-10');
      await ctx.call('PATCH', `/api/contracts/${canc}`, { cookie: a.cookie, body: { status: 'canceled' } });
      await bill(b.cookie, 'De outro', 7000, 1, '2026-12-10');
      const res = await preview(a.cookie, w, ofx({ id: 'g1', date: '20261210', amount: '-70.00' }));
      expect(res.json.items[0].status).toBe('new');
    });

    it('entrada casa com valor a receber (e só com ele): dá baixa e cria uma entrada', async () => {
      const u = await ctx.newUser('bill8@example.com');
      const w = await wallet(u.cookie);
      const rec = await bill(u.cookie, 'Mensalidade Ana', 15000, 2, '2026-12-20', 'receivable');
      await bill(u.cookie, 'Conta de luz', 15000, 1, '2026-12-20', 'payable');
      const file = ofx({ id: 'r1', date: '20261219', amount: '150.00', memo: 'Pix Ana' });
      const pv = await preview(u.cookie, w, file);
      expect(pv.json.items[0].status).toBe('bill');
      expect(pv.json.items[0].bill.name).toBe('Mensalidade Ana');
      const ok = await confirm(u.cookie, w, file);
      expect(ok.json).toMatchObject({ imported: 0, billsPaid: 1 });
      const tx = await list(u.cookie, '2026-12');
      expect(tx).toHaveLength(1);
      expect(tx[0]).toMatchObject({ kind: 'income', amountCents: 15000, source: 'installment' });
      const open = await installments(u.cookie);
      expect(open.map((i) => `${i.name}:${i.number}`).sort()).toEqual(['Conta de luz:1', 'Mensalidade Ana:2']);
      expect(rec).toBeTruthy();
    });
  });
});
