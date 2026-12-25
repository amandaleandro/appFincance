import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
const OWNER_URL = process.env.TEST_OWNER_URL ?? 'postgres://postgres@127.0.0.1:54329/appfin_test';
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

async function makeAdmin(email: string) {
  const u = await ctx.newUser(email);
  const owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query('update users set is_admin = true where id = $1', [u.id]);
  await owner.end();
  return u;
}

describe('administração', () => {
  it('quem não é admin recebe 404 em tudo; sem sessão, 401', async () => {
    const u = await ctx.newUser('adm-comum@example.com');
    for (const [m, url] of [['GET', '/api/admin/overview'], ['GET', '/api/admin/users']] as const) {
      expect((await ctx.call(m, url, { cookie: u.cookie })).status).toBe(404);
      expect((await ctx.call(m, url)).status).toBe(401);
    }
    expect((await ctx.call('POST', `/api/admin/users/${u.id}/block`, { cookie: u.cookie })).status).toBe(404);
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).json.isAdmin).toBe(false);
  });

  it('admin vê o resumo e a lista, sem nenhum dado financeiro', async () => {
    const admin = await makeAdmin('adm-1@example.com');
    const alvo = await ctx.newUser('alvo-1@example.com');
    const wallet = (await ctx.call('GET', '/api/accounts', { cookie: alvo.cookie })).json.items[0].id;
    await ctx.call('POST', '/api/transactions', { cookie: alvo.cookie, body: { walletId: wallet, kind: 'expense', amountCents: 12_34, description: 'SEGREDO-FINANCEIRO' } });

    const ov = (await ctx.call('GET', '/api/admin/overview', { cookie: admin.cookie })).json;
    expect(ov.users.total).toBeGreaterThanOrEqual(2);
    expect(ov.system.database).toBe('ok');

    const list = await ctx.call('GET', '/api/admin/users', { cookie: admin.cookie });
    expect(list.status).toBe(200);
    expect(list.json.items.some((i: { email: string }) => i.email === 'alvo-1@example.com')).toBe(true);
    const raw = JSON.stringify(list.json) + JSON.stringify(ov);
    expect(raw).not.toContain('SEGREDO-FINANCEIRO');
    expect(raw).not.toContain('1234');
    expect(raw).not.toMatch(/password_?hash|tokenHash|codeHash/i);

    const found = (await ctx.call('GET', '/api/admin/users?q=alvo-1', { cookie: admin.cookie })).json.items;
    expect(found).toHaveLength(1);
  });

  it('bloquear derruba a sessão e impede nova entrada; liberar volta ao normal', async () => {
    const admin = await makeAdmin('adm-2@example.com');
    const alvo = await ctx.newUser('alvo-2@example.com');
    expect((await ctx.call('GET', '/api/me', { cookie: alvo.cookie })).status).toBe(200);

    const b = await ctx.call('POST', `/api/admin/users/${alvo.id}/block`, { cookie: admin.cookie });
    expect(b.status).toBe(200);
    expect((await ctx.call('GET', '/api/me', { cookie: alvo.cookie })).status).toBe(401);

    const status = (await ctx.call('GET', '/api/admin/users?q=alvo-2', { cookie: admin.cookie })).json.items[0];
    expect(status.blockedAt).not.toBeNull();

    expect((await ctx.call('POST', `/api/admin/users/${alvo.id}/unblock`, { cookie: admin.cookie })).status).toBe(200);
    expect((await ctx.call('GET', '/api/admin/users?q=alvo-2', { cookie: admin.cookie })).json.items[0].blockedAt).toBeNull();
  });

  it('conta bloqueada não consegue entrar nem com código de recuperação válido', async () => {
    const admin = await makeAdmin('adm-3@example.com');
    const alvo = await ctx.newUser('alvo-3@example.com');
    const { codes } = (await ctx.call('POST', `/api/admin/users/${alvo.id}/recovery-codes`, { cookie: admin.cookie })).json;
    expect(codes).toHaveLength(10);
    await ctx.call('POST', `/api/admin/users/${alvo.id}/block`, { cookie: admin.cookie });
    const login = await ctx.call('POST', '/api/auth/recovery/login', { body: { email: 'alvo-3@example.com', code: codes[0] } });
    expect(login.status).toBe(403);
    expect(login.json.error).toBe('account_blocked');
    // e gerar código para conta bloqueada é recusado
    expect((await ctx.call('POST', `/api/admin/users/${alvo.id}/recovery-codes`, { cookie: admin.cookie })).status).toBe(409);
  });

  it('códigos gerados pelo admin funcionam uma vez para a pessoa e substituem os antigos', async () => {
    const admin = await makeAdmin('adm-4@example.com');
    const alvo = await ctx.newUser('alvo-4@example.com');
    const first = (await ctx.call('POST', `/api/admin/users/${alvo.id}/recovery-codes`, { cookie: admin.cookie })).json.codes as string[];
    const second = (await ctx.call('POST', `/api/admin/users/${alvo.id}/recovery-codes`, { cookie: admin.cookie })).json.codes as string[];
    expect((await ctx.call('POST', '/api/auth/recovery/login', { body: { email: 'alvo-4@example.com', code: first[0] } })).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/recovery/login', { body: { email: 'alvo-4@example.com', code: second[0] } })).status).toBe(200);
    expect((await ctx.call('POST', '/api/auth/recovery/login', { body: { email: 'alvo-4@example.com', code: second[0] } })).status).toBe(401);
  });

  it('não dá para agir sobre si mesmo nem sobre outro admin', async () => {
    const a1 = await makeAdmin('adm-5@example.com');
    const a2 = await makeAdmin('adm-6@example.com');
    expect((await ctx.call('POST', `/api/admin/users/${a1.id}/block`, { cookie: a1.cookie })).status).toBe(409);
    expect((await ctx.call('POST', `/api/admin/users/${a2.id}/block`, { cookie: a1.cookie })).status).toBe(409);
    expect((await ctx.call('DELETE', `/api/admin/users/${a2.id}`, { cookie: a1.cookie, body: { confirm: 'adm-6@example.com' } })).status).toBe(409);
  });

  it('apagar exige digitar o e-mail certo e some com a conta', async () => {
    const admin = await makeAdmin('adm-7@example.com');
    const alvo = await ctx.newUser('alvo-7@example.com');
    expect((await ctx.call('DELETE', `/api/admin/users/${alvo.id}`, { cookie: admin.cookie, body: { confirm: 'outro@example.com' } })).status).toBe(422);
    expect((await ctx.call('DELETE', `/api/admin/users/${alvo.id}`, { cookie: admin.cookie, body: { confirm: 'ALVO-7@example.com' } })).status).toBe(204);
    expect((await ctx.call('GET', '/api/admin/users?q=alvo-7', { cookie: admin.cookie })).json.items).toHaveLength(0);
  });

  it('ninguém vira admin por rota: não há como enviar isAdmin', async () => {
    const u = await ctx.newUser('sem-poder@example.com');
    await ctx.call('PATCH', '/api/me', { cookie: u.cookie, body: { displayName: 'X', isAdmin: true } });
    expect((await ctx.call('GET', '/api/admin/overview', { cookie: u.cookie })).status).toBe(404);
  });
});
