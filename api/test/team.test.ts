import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OWNER_URL, setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const wait = (ms: number) => new Promise<string>((done) => setTimeout(() => done('esperando'), ms));
const PASSWORD = 'Cavalo-Bateria-91';
type Person = { id: string; cookie: string };

async function invite(owner: Person, role: 'editor' | 'viewer' = 'editor') {
  const r = await ctx.call('POST', '/api/team/invites', { cookie: owner.cookie, body: { label: 'Convite', role } });
  expect(r.status).toBe(201);
  return r.json as { id: string; token: string };
}

const register = (email: string, token?: string) =>
  ctx.call('POST', '/api/auth/password/register', { body: { email, displayName: `Nome ${email}`, password: PASSWORD, invite: token } });

async function join(owner: Person, email: string, role: 'editor' | 'viewer' = 'editor'): Promise<Person> {
  const { token } = await invite(owner, role);
  const r = await register(email, token);
  expect(r.status).toBe(201);
  return { id: r.json.user.id, cookie: String(r.headers['set-cookie']).split(';')[0]! };
}

const walletOf = async (p: Person) => (await ctx.call('GET', '/api/accounts', { cookie: p.cookie })).json.items[0].id as string;
const spend = async (p: Person, description: string) =>
  ctx.call('POST', '/api/transactions', { cookie: p.cookie, body: { walletId: await walletOf(p), kind: 'expense', amountCents: 1000, description } });
const list = async (p: Person) => (await ctx.call('GET', '/api/export?format=csv', { cookie: p.cookie })).body;

describe('equipe', () => {
  it('quem entra pelo convite vê e lança nos mesmos dados, com o cadastro fechado', async () => {
    const owner = await ctx.newUser('dona@example.com');
    const other = await ctx.newUser('outra-empresa@example.com');
    await spend(owner, 'Lançado pela dona');
    await spend(other, 'Segredo da outra empresa');

    expect((await register('sem-convite@example.com')).json.error).toBe('registration_closed');
    const ana = await join(owner, 'ana@example.com');

    expect((await spend(ana, 'Lançado pela Ana')).status).toBe(201);
    for (const p of [owner, ana]) {
      const csv = await list(p);
      expect(csv).toContain('Lançado pela dona');
      expect(csv).toContain('Lançado pela Ana');
      expect(csv).not.toContain('Segredo');
    }
    const cats = async (p: Person) => (await ctx.call('GET', '/api/categories', { cookie: p.cookie })).json.items.map((c: { id: string }) => c.id);
    expect(await cats(ana)).toEqual(await cats(owner));

    const me = (await ctx.call('GET', '/api/me', { cookie: ana.cookie })).json;
    expect(me).toMatchObject({ user: { id: ana.id, email: 'ana@example.com' }, role: 'editor' });
    expect((await ctx.call('GET', '/api/me', { cookie: owner.cookie })).json.role).toBe('owner');

    const log = await ctx.owner.query("select user_id, owner_id from audit_log where action = 'transaction.create' and user_id = $1", [ana.id]);
    expect(log.rows).toEqual([{ user_id: ana.id, owner_id: owner.id }]);
  });

  it('o convite serve uma vez, vence, pode ser cancelado e não é guardado em texto', async () => {
    const owner = await ctx.newUser('dona2@example.com');
    const used = await invite(owner);
    expect((await ctx.call('POST', '/api/auth/invite', { body: { token: used.token } })).json).toEqual({ role: 'editor', invitedBy: 'dona2@example.com' });
    expect((await register('b1@example.com', used.token)).status).toBe(201);
    expect((await register('b2@example.com', used.token)).json.error).toBe('invite_invalid');

    const expired = await invite(owner);
    await ctx.owner.query("update team_invites set expires_at = now() - interval '1 minute' where id = $1", [expired.id]);
    expect((await register('b3@example.com', expired.token)).status).toBe(404);

    const canceled = await invite(owner);
    expect((await ctx.call('DELETE', `/api/team/invites/${canceled.id}`, { cookie: owner.cookie })).status).toBe(204);
    expect((await register('b4@example.com', canceled.token)).status).toBe(404);

    const open = await invite(owner);
    expect(JSON.stringify((await ctx.owner.query('select * from team_invites')).rows)).not.toContain(open.token);
    // e-mail repetido não gasta o convite
    expect((await register('b1@example.com', open.token)).json.error).toBe('email_in_use');
    expect((await register('b5@example.com', open.token)).status).toBe(201);
  });

  it('dois cadastros ao mesmo tempo com o mesmo convite: só um entra', async () => {
    const owner = await ctx.newUser('dona-corrida@example.com');
    const { token } = await invite(owner);
    const r = await Promise.all([register('c1@example.com', token), register('c2@example.com', token)]);
    expect(r.map((x) => x.status).sort()).toEqual([201, 404]);
  });

  it('quem só vê não altera nada, e a mudança de permissão vale na hora', async () => {
    const owner = await ctx.newUser('dona3@example.com');
    await spend(owner, 'Visível');
    const leo = await join(owner, 'leo@example.com', 'viewer');
    expect(await list(leo)).toContain('Visível');
    for (const [m, url] of [['POST', '/api/transactions'], ['POST', '/api/balance'], ['DELETE', `/api/transactions/${owner.id}`], ['POST', '/api/accounts']] as const) {
      expect((await ctx.call(m, url, { cookie: leo.cookie, body: {} })).json.error).toBe('read_only');
    }
    expect((await ctx.call('PATCH', '/api/me', { cookie: leo.cookie, body: { displayName: 'Leo' } })).status).toBe(200);
    expect((await ctx.call('PATCH', `/api/team/members/${leo.id}`, { cookie: owner.cookie, body: { role: 'editor' } })).status).toBe(200);
    expect((await spend(leo, 'Agora pode')).status).toBe(201);
  });

  it('a equipe não gere equipe, não baixa o arquivo completo e não liga avisos, calendário ou Telegram', async () => {
    const owner = await ctx.newUser('dona4@example.com');
    const eva = await join(owner, 'eva@example.com');
    for (const [m, url] of [
      ['GET', '/api/team'], ['POST', '/api/team/invites'], ['PATCH', `/api/team/members/${eva.id}`], ['DELETE', `/api/team/members/${owner.id}`],
      ['GET', '/api/export'], ['GET', '/api/push/status'], ['POST', '/api/push/subscribe'], ['GET', '/api/calendar-link'], ['POST', '/api/calendar-link'], ['GET', '/api/telegram'], ['POST', '/api/telegram/link-code'],
    ] as const) {
      const r = await ctx.call(m, url, { cookie: eva.cookie, body: m === 'GET' ? undefined : {} });
      expect([url, r.status, r.json?.error]).toEqual([url, 403, 'owner_only']);
    }
  });

  it('um dono não mexe na equipe de outro', async () => {
    const a = await ctx.newUser('dona5@example.com');
    const b = await ctx.newUser('dona6@example.com');
    const m = await join(a, 'm5@example.com');
    const i = await invite(a);
    expect((await ctx.call('GET', '/api/team', { cookie: b.cookie })).json).toEqual({ members: [], invites: [] });
    expect((await ctx.call('PATCH', `/api/team/members/${m.id}`, { cookie: b.cookie, body: { role: 'viewer' } })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/team/members/${m.id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await ctx.call('DELETE', `/api/team/invites/${i.id}`, { cookie: b.cookie })).status).toBe(404);
    const t = (await ctx.call('GET', '/api/team', { cookie: a.cookie })).json;
    expect(t.members).toHaveLength(1);
    expect(t.members[0].lastSeenAt).toBeTruthy();
    expect(t.invites).toHaveLength(1);
  });

  it('tirar da equipe corta o acesso na hora e mantém o que a pessoa lançou', async () => {
    const owner = await ctx.newUser('dona7@example.com');
    const rui = await join(owner, 'rui@example.com');
    await spend(rui, 'Feito pelo Rui');
    expect((await ctx.call('DELETE', `/api/team/members/${rui.id}`, { cookie: owner.cookie })).status).toBe(204);
    expect((await ctx.call('GET', '/api/accounts', { cookie: rui.cookie })).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/password/login', { body: { email: 'rui@example.com', password: PASSWORD } })).status).toBe(401);
    expect(await list(owner)).toContain('Feito pelo Rui');
  });

  it('a pessoa que apaga o próprio login não apaga nada do dono; o dono que apaga a conta leva a equipe junto', async () => {
    const owner = await ctx.newUser('dona8@example.com');
    const bia = await join(owner, 'bia@example.com');
    const caio = await join(owner, 'caio@example.com');
    await spend(bia, 'Feito pela Bia');
    expect((await ctx.call('DELETE', '/api/me', { cookie: bia.cookie, body: { confirm: 'APAGAR' } })).status).toBe(204);
    expect(await list(owner)).toContain('Feito pela Bia');
    expect((await ctx.call('DELETE', '/api/me', { cookie: owner.cookie, body: { confirm: 'APAGAR' } })).status).toBe(204);
    expect((await ctx.call('GET', '/api/me', { cookie: caio.cookie })).status).toBe(401);
    expect((await ctx.owner.query('select 1 from users where id = any($1)', [[owner.id, bia.id, caio.id]])).rows).toHaveLength(0);
  });

  it('conta do dono bloqueada: a equipe sai e não entra', async () => {
    const owner = await ctx.newUser('dona9@example.com');
    const ivo = await join(owner, 'ivo@example.com');
    await ctx.owner.query('update users set blocked_at = now() where id = $1', [owner.id]);
    expect((await ctx.call('GET', '/api/me', { cookie: ivo.cookie })).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/password/login', { body: { email: 'ivo@example.com', password: PASSWORD } })).json.error).toBe('account_blocked');
  });

  it('limita o tamanho da equipe', async () => {
    const owner = await ctx.newUser('dona10@example.com');
    for (let i = 0; i < 20; i++) await invite(owner);
    expect((await ctx.call('POST', '/api/team/invites', { cookie: owner.cookie, body: { label: 'x', role: 'editor' } })).json.error).toBe('team_full');
  });

  it('convite de conta bloqueada não é gasto, e a entrada fica ligada à conta do dono', async () => {
    const owner = await ctx.newUser('bloqueio@example.com');
    const { token } = await invite(owner);
    await ctx.owner.query('update users set blocked_at = now() where id = $1', [owner.id]);
    expect((await register('lia@example.com', token)).json.error).toBe('account_blocked');
    await ctx.owner.query('update users set blocked_at = null where id = $1', [owner.id]);
    const r = await register('lia@example.com', token);
    expect(r.status).toBe(201);
    const log = await ctx.owner.query("select owner_id from audit_log where action = 'team.joined' and user_id = $1", [r.json.user.id]);
    expect(log.rows).toEqual([{ owner_id: owner.id }]);
  });

  it('duas pessoas ao mesmo tempo não duplicam anotações nem erram o saldo', async () => {
    const owner = await ctx.newUser('juntos@example.com');
    const ana = await join(owner, 'ana-juntos@example.com');
    const both = (url: string, body: unknown) => Promise.all([owner, ana, owner, ana].map((p) => ctx.call('POST', url, { cookie: p.cookie, body })));
    const notes = await both('/api/notes/confirm', { text: 'gastos\n10/12 papel 80,00\n11/12 caneta 20,00' });
    expect(notes.map((r) => r.json.imported).sort()).toEqual([0, 0, 0, 2]);
    expect((await both('/api/balance', { balanceCents: 50_000 })).map((r) => r.status)).toEqual([200, 200, 200, 200]);
    expect((await ctx.call('GET', '/api/balance', { cookie: owner.cookie })).json.balanceCents).toBe(50_000);

    const account = (await ctx.call('POST', '/api/v2/accounts', { cookie: ana.cookie, body: { name: 'Caixa', kind: 'cash' } })).json.id;
    await both(`/api/v2/accounts/${account}/adjust`, { balanceCents: 700 });
    expect((await ctx.call('GET', '/api/v2/accounts', { cookie: owner.cookie })).json.items[0].balanceCents).toBe(700);
    const entry = await ctx.call('POST', '/api/v2/entries', { cookie: ana.cookie, body: { accountId: account, occurredOn: '2026-12-10', amountCents: -100 } });
    await ctx.call('DELETE', `/api/v2/entries/${entry.json.id}`, { cookie: ana.cookie });
    const log = await ctx.owner.query("select action from audit_log where owner_id = $1 and user_id = $2 and action like 'entry.%' order by id", [owner.id, ana.id]);
    expect(log.rows.map((r) => r.action)).toEqual(['entry.create', 'entry.delete']);
  });

  it('extrato e acertos de saldo esperam quem já está mudando os mesmos dados', async () => {
    const owner = await ctx.newUser('fila@example.com');
    const walletId = await walletOf(owner);
    const content = '<OFX><BANKTRANLIST><STMTTRN><TRNTYPE>OTHER<DTPOSTED>20261210120000<TRNAMT>-80.00<FITID>F1<MEMO>papel</STMTTRN></BANKTRANLIST></OFX>';
    const other = new pg.Client({ connectionString: OWNER_URL });
    await other.connect();
    try {
      for (const [url, body] of [
        ['/api/imports/confirm', { walletId, content }],
        ['/api/balance', { balanceCents: 100 }],
        [`/api/accounts/${walletId}/balance`, { balanceCents: 200 }],
      ] as const) {
        await other.query('begin');
        await other.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [`data:${owner.id}`]);
        const call = ctx.call('POST', url, { cookie: owner.cookie, body });
        expect([url, await Promise.race([call.then(() => 'passou'), wait(300)])]).toEqual([url, 'esperando']);
        await other.query('commit');
        expect((await call).status).toBe(200);
      }
    } finally {
      await other.end();
    }
  });

  it('bloquear o dono durante o cadastro não gasta o convite', async () => {
    const owner = await ctx.newUser('corrida@example.com');
    const { token } = await invite(owner);
    const other = new pg.Client({ connectionString: OWNER_URL });
    await other.connect();
    try {
      await other.query('begin');
      await other.query('update users set blocked_at = now() where id = $1', [owner.id]);
      const call = register('nina@example.com', token);
      await Promise.race([call, wait(300)]);
      await other.query('commit');
      expect((await call).json.error).toBe('account_blocked');
    } finally {
      await other.end();
    }
    expect((await ctx.owner.query('select 1 from users where email = $1', ['nina@example.com'])).rows).toHaveLength(0);
    await ctx.owner.query('update users set blocked_at = null where id = $1', [owner.id]);
    expect((await register('nina@example.com', token)).status).toBe(201);
  });

  it('apagar uma perna de transferência fica registrado como transferência', async () => {
    const owner = await ctx.newUser('transf@example.com');
    const make = async (name: string) => (await ctx.call('POST', '/api/v2/accounts', { cookie: owner.cookie, body: { name, kind: 'cash' } })).json.id;
    const [fromAccountId, toAccountId] = [await make('A'), await make('B')];
    const { transferId } = (await ctx.call('POST', '/api/v2/transfers', { cookie: owner.cookie, body: { fromAccountId, toAccountId, amountCents: 500, occurredOn: '2026-12-10' } })).json;
    const leg = (await ctx.call('GET', '/api/v2/entries?month=2026-12', { cookie: owner.cookie })).json.items[0];
    expect((await ctx.call('DELETE', `/api/v2/entries/${leg.id}`, { cookie: owner.cookie })).status).toBe(204);
    const log = await ctx.owner.query("select entity, entity_id from audit_log where owner_id = $1 and action = 'transfer.delete'", [owner.id]);
    expect(log.rows).toEqual([{ entity: 'transfer', entity_id: transferId }]);
  });
});
