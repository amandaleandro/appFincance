import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { passkeyCredentials, wallets } from '../src/db/schema.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

async function walletId(cookie: string, kind: 'business' | 'personal') {
  const res = await ctx.call('GET', '/api/wallets', { cookie });
  return res.json.items.find((w: { kind: string }) => w.kind === kind).id as string;
}

describe('cadastro e sessão', () => {
  it('o primeiro cadastro é aberto; depois fecha', async () => {
    const first = await ctx.call('POST', '/api/auth/register/options', {
      body: { email: 'Amanda@Example.com', displayName: 'Amanda' },
    });
    expect(first.status).toBe(200);
    expect(first.json.options.challenge).toBeTruthy();
    expect(first.json.options.rp.id).toBe('localhost');
    expect(first.json.options.authenticatorSelection.userVerification).toBe('required');

    await ctx.newUser('primeira@example.com');
    const second = await ctx.call('POST', '/api/auth/register/options', {
      body: { email: 'outra@example.com', displayName: 'Outra' },
    });
    expect(second.status).toBe(403);
    expect(second.json.error).toBe('registration_closed');
  });

  it('login/options devolve um challenge de uso único', async () => {
    const res = await ctx.call('POST', '/api/auth/login/options');
    expect(res.status).toBe(200);
    expect(res.json.challengeId).toBeTruthy();
    const bad = await ctx.call('POST', '/api/auth/login/verify', {
      body: { challengeId: '00000000-0000-4000-8000-000000000000', response: { id: 'x', type: 'public-key' } },
    });
    expect(bad.status).toBe(400);
  });

  it('rotas privadas exigem sessão', async () => {
    expect((await ctx.call('GET', '/api/transactions?month=2026-12')).status).toBe(401);
    expect((await ctx.call('GET', '/api/me', { cookie: 'session=lixo' })).status).toBe(401);
  });

  it('logout encerra a sessão no servidor', async () => {
    const u = await ctx.newUser('logout@example.com');
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).status).toBe(200);
    expect((await ctx.call('POST', '/api/auth/logout', { cookie: u.cookie })).status).toBe(204);
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).status).toBe(401);
  });

  it('mutações exigem a origem do app (defesa contra CSRF)', async () => {
    const u = await ctx.newUser('csrf@example.com');
    const body = { walletId: await walletId(u.cookie, 'personal'), kind: 'expense', amountCents: 1000 };
    expect((await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body, origin: null })).status).toBe(403);
    expect((await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body, origin: 'https://evil.example' })).status).toBe(403);
    expect((await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body })).status).toBe(201);
  });

  it('respostas da API não ficam em cache e levam cabeçalhos de segurança', async () => {
    const res = await ctx.call('GET', '/api/health');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('lançamentos', () => {
  it('valida valores em centavos', async () => {
    const u = await ctx.newUser('valores@example.com');
    const wid = await walletId(u.cookie, 'personal');
    for (const amountCents of [0, -5, 1.5, 10 ** 12, '100']) {
      const res = await ctx.call('POST', '/api/transactions', {
        cookie: u.cookie,
        body: { walletId: wid, kind: 'expense', amountCents },
      });
      expect(res.status, `amountCents=${String(amountCents)}`).toBe(400);
    }
  });

  it('categoria precisa ser do mesmo tipo do lançamento', async () => {
    const u = await ctx.newUser('categoria@example.com');
    const wid = await walletId(u.cookie, 'personal');
    const cats = (await ctx.call('GET', '/api/categories', { cookie: u.cookie })).json.items as { id: string; kind: string }[];
    const income = cats.find((c) => c.kind === 'income')!;
    const res = await ctx.call('POST', '/api/transactions', {
      cookie: u.cookie,
      body: { walletId: wid, categoryId: income.id, kind: 'expense', amountCents: 500 },
    });
    expect(res.status).toBe(422);
  });

  it('resumo soma por carteira e mês', async () => {
    const u = await ctx.newUser('resumo@example.com');
    const wid = await walletId(u.cookie, 'personal');
    const add = (kind: string, amountCents: number, occurredOn: string) =>
      ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: wid, kind, amountCents, occurredOn } });
    await add('income', 500_000, '2026-11-30');
    await add('income', 300_000, '2026-12-05');
    await add('expense', 45_050, '2026-12-10');
    const res = await ctx.call('GET', '/api/summary?month=2026-12', { cookie: u.cookie });
    const personal = res.json.wallets.find((w: { kind: string }) => w.kind === 'personal');
    expect(personal.incomeMonthCents).toBe(300_000);
    expect(personal.expenseMonthCents).toBe(45_050);
    expect(personal.balanceCents).toBe(500_000 + 300_000 - 45_050);
  });
});

describe('isolamento entre usuários (RLS)', () => {
  it('um usuário não vê, não apaga e não referencia dados de outro', async () => {
    const a = await ctx.newUser('a@example.com');
    const b = await ctx.newUser('b@example.com');
    const walletA = await walletId(a.cookie, 'personal');

    const created = await ctx.call('POST', '/api/transactions', {
      cookie: a.cookie,
      body: { walletId: walletA, kind: 'income', amountCents: 123_45, occurredOn: '2026-12-01' },
    });
    expect(created.status).toBe(201);

    // B não enxerga
    const listB = await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: b.cookie });
    expect(listB.json.items).toHaveLength(0);
    // B não apaga
    expect((await ctx.call('DELETE', `/api/transactions/${created.json.id}`, { cookie: b.cookie })).status).toBe(404);
    // B não lança na carteira de A (FK composta)
    const cross = await ctx.call('POST', '/api/transactions', {
      cookie: b.cookie,
      body: { walletId: walletA, kind: 'expense', amountCents: 100 },
    });
    expect(cross.status).toBe(422);
    // A continua com o dado
    const listA = await ctx.call('GET', '/api/transactions?month=2026-12', { cookie: a.cookie });
    expect(listA.json.items).toHaveLength(1);
  });

  it('o banco falha fechado: sem app.user_id nenhuma linha aparece', async () => {
    const a = await ctx.newUser('fechado@example.com');
    await ctx.call('POST', '/api/transactions', {
      cookie: a.cookie,
      body: { walletId: await walletId(a.cookie, 'personal'), kind: 'income', amountCents: 100 },
    });
    // Conexão crua do runtime, sem definir app.user_id
    const raw = await ctx.database.pool.query('select count(*)::int as n from transactions');
    expect(raw.rows[0].n).toBe(0);
    const rawWallets = await ctx.database.pool.query('select count(*)::int as n from wallets');
    expect(rawWallets.rows[0].n).toBe(0);
  });

  it('o banco recusa gravar linha em nome de outro usuário', async () => {
    const a = await ctx.newUser('dono@example.com');
    const b = await ctx.newUser('intruso@example.com');
    await expect(
      ctx.database.withUser(b.id, (tx) => tx.insert(wallets).values({ userId: a.id, kind: 'personal', name: 'x' })),
    ).rejects.toThrow();
  });

  it('o papel do runtime não é superuser nem ignora RLS', async () => {
    const { rows } = await ctx.database.pool.query(
      'select rolsuper, rolbypassrls from pg_roles where rolname = current_user',
    );
    expect(rows[0]).toEqual({ rolsuper: false, rolbypassrls: false });
  });

  it('o log de auditoria é append-only para o runtime', async () => {
    await expect(ctx.database.pool.query('delete from audit_log')).rejects.toThrow(/permission denied/);
    await expect(ctx.database.pool.query("update audit_log set action = 'x'")).rejects.toThrow(/permission denied/);
    await expect(ctx.database.pool.query('select * from audit_log')).rejects.toThrow(/permission denied/);
  });
});

describe('alunos e cobranças', () => {
  it('gera, paga uma vez e cria a receita no Negócio', async () => {
    const u = await ctx.newUser('personal@example.com');
    const student = await ctx.call('POST', '/api/students', {
      cookie: u.cookie,
      body: { name: 'Ana', amountCents: 150_00, billingDay: 5 },
    });
    expect(student.status).toBe(201);
    expect(student.json.planName).toBe('Mensal');

    const gen1 = await ctx.call('POST', '/api/charges/generate', { cookie: u.cookie, body: { month: '2020-01' } });
    const gen2 = await ctx.call('POST', '/api/charges/generate', { cookie: u.cookie, body: { month: '2020-01' } });
    expect(gen1.json.created).toBe(1);
    expect(gen2.json.created).toBe(0);

    const list = await ctx.call('GET', '/api/charges?month=2020-01', { cookie: u.cookie });
    expect(list.json.items).toHaveLength(1);
    expect(list.json.items[0]).toMatchObject({ studentName: 'Ana', dueOn: '2020-01-05', amountCents: 150_00, status: 'overdue' });

    const sum1 = await ctx.call('GET', '/api/summary?month=2020-01', { cookie: u.cookie });
    expect(sum1.json.charges.overdueCents).toBe(150_00);

    const chargeId = list.json.items[0].id as string;
    const pay1 = await ctx.call('POST', `/api/charges/${chargeId}/pay`, { cookie: u.cookie, body: { paidOn: '2020-01-06' } });
    const pay2 = await ctx.call('POST', `/api/charges/${chargeId}/pay`, { cookie: u.cookie, body: { paidOn: '2020-01-09' } });
    expect(pay1.json).toMatchObject({ status: 'paid', paidOn: '2020-01-06' });
    expect(pay2.json).toMatchObject({ status: 'paid', paidOn: '2020-01-06' }); // idempotente

    const trx = await ctx.call('GET', '/api/transactions?month=2020-01', { cookie: u.cookie });
    expect(trx.json.items).toHaveLength(1);
    expect(trx.json.items[0]).toMatchObject({ kind: 'income', amountCents: 150_00, source: 'charge' });

    const sum2 = await ctx.call('GET', '/api/summary?month=2020-01', { cookie: u.cookie });
    const business = sum2.json.wallets.find((w: { kind: string }) => w.kind === 'business');
    expect(business).toMatchObject({ balanceCents: 150_00, incomeMonthCents: 150_00 });
    expect(sum2.json.charges).toMatchObject({ overdueCents: 0, receivedCents: 150_00 });

    // O recebimento de cobrança não pode ser apagado direto
    expect((await ctx.call('DELETE', `/api/transactions/${trx.json.items[0].id}`, { cookie: u.cookie })).status).toBe(409);
    // Cobrança paga não cancela
    expect((await ctx.call('POST', `/api/charges/${chargeId}/cancel`, { cookie: u.cookie })).status).toBe(409);
  });

  it('aluno inativo não gera cobrança; cobrança cancelada não pode ser paga', async () => {
    const u = await ctx.newUser('inativo@example.com');
    const keep = await ctx.call('POST', '/api/students', { cookie: u.cookie, body: { name: 'Bia', amountCents: 100_00, billingDay: 10 } });
    const drop = await ctx.call('POST', '/api/students', { cookie: u.cookie, body: { name: 'Caio', amountCents: 100_00, billingDay: 10 } });
    await ctx.call('PATCH', `/api/students/${drop.json.id}`, { cookie: u.cookie, body: { active: false } });
    const gen = await ctx.call('POST', '/api/charges/generate', { cookie: u.cookie, body: { month: '2020-02' } });
    expect(gen.json.created).toBe(1);
    const list = await ctx.call('GET', '/api/charges?month=2020-02', { cookie: u.cookie });
    expect(list.json.items[0].studentId).toBe(keep.json.id);
    const id = list.json.items[0].id as string;
    expect((await ctx.call('POST', `/api/charges/${id}/cancel`, { cookie: u.cookie })).status).toBe(200);
    expect((await ctx.call('POST', `/api/charges/${id}/pay`, { cookie: u.cookie, body: {} })).status).toBe(409);
  });

  it('dia de cobrança vai de 1 a 28', async () => {
    const u = await ctx.newUser('dia@example.com');
    for (const billingDay of [0, 29, 31]) {
      const res = await ctx.call('POST', '/api/students', { cookie: u.cookie, body: { name: 'X', amountCents: 100, billingDay } });
      expect(res.status).toBe(400);
    }
  });

  it('cobranças de outro usuário não aparecem nem podem ser pagas', async () => {
    const a = await ctx.newUser('cob-a@example.com');
    const b = await ctx.newUser('cob-b@example.com');
    await ctx.call('POST', '/api/students', { cookie: a.cookie, body: { name: 'Dani', amountCents: 200_00, billingDay: 3 } });
    await ctx.call('POST', '/api/charges/generate', { cookie: a.cookie, body: { month: '2020-03' } });
    const chargeId = (await ctx.call('GET', '/api/charges?month=2020-03', { cookie: a.cookie })).json.items[0].id as string;
    expect((await ctx.call('GET', '/api/charges?month=2020-03', { cookie: b.cookie })).json.items).toHaveLength(0);
    expect((await ctx.call('POST', `/api/charges/${chargeId}/pay`, { cookie: b.cookie, body: {} })).status).toBe(404);
    expect((await ctx.call('POST', '/api/charges/generate', { cookie: b.cookie, body: { month: '2020-03' } })).json.created).toBe(0);
  });
});

describe('gerenciar passkeys', () => {
  async function addKey(userId: string, id: string, label: string) {
    await ctx.database.db
      .insert(passkeyCredentials)
      .values({ id, userId, publicKey: Buffer.from([1, 2, 3]), counter: 0, transports: [], label });
  }

  it('lista só as passkeys do próprio usuário, sem expor a chave', async () => {
    const a = await ctx.newUser('pk-a@example.com');
    const b = await ctx.newUser('pk-b@example.com');
    await addKey(a.id, 'key-a1', 'iPhone');
    await addKey(b.id, 'key-b1', 'Outro');
    const res = await ctx.call('GET', '/api/auth/credentials', { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect(res.json.items.map((c: { id: string }) => c.id)).toEqual(['key-a1']);
    expect(JSON.stringify(res.json)).not.toContain('publicKey');
  });

  it('não deixa remover a última passkey nem a de outro usuário', async () => {
    const a = await ctx.newUser('pk-c@example.com');
    const b = await ctx.newUser('pk-d@example.com');
    await addKey(a.id, 'key-c1', 'iPhone');
    await addKey(b.id, 'key-d1', 'Do outro');
    const last = await ctx.call('DELETE', '/api/auth/credentials/key-c1', { cookie: a.cookie });
    expect(last.status).toBe(409);
    expect(last.json.error).toBe('last_passkey');
    const other = await ctx.call('DELETE', '/api/auth/credentials/key-d1', { cookie: a.cookie });
    expect(other.status).toBe(404);
  });

  it('remove uma passkey quando há outra', async () => {
    const a = await ctx.newUser('pk-e@example.com');
    await addKey(a.id, 'key-e1', 'iPhone');
    await addKey(a.id, 'key-e2', 'iPad');
    const res = await ctx.call('DELETE', '/api/auth/credentials/key-e2', { cookie: a.cookie });
    expect(res.status).toBe(204);
    const list = await ctx.call('GET', '/api/auth/credentials', { cookie: a.cookie });
    expect(list.json.items).toHaveLength(1);
  });

  it('exige sessão para listar e para iniciar o cadastro de outro aparelho', async () => {
    expect((await ctx.call('GET', '/api/auth/credentials')).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/credentials/options')).status).toBe(401);
  });

  it('options do novo aparelho exclui as passkeys já cadastradas', async () => {
    const a = await ctx.newUser('pk-f@example.com');
    await addKey(a.id, 'key-f1', 'iPhone');
    const res = await ctx.call('POST', '/api/auth/credentials/options', { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect(res.json.options.excludeCredentials.map((c: { id: string }) => c.id)).toContain('key-f1');
  });
});
