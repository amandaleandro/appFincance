import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { passwordProblem } from '../src/lib/password.js';
import { passkeyCredentials } from '../src/db/schema.js';
import { setup } from './helpers.js';

/** Cookie de sessão a partir do Set-Cookie da resposta. */
const cookieOf = (r: { headers: Record<string, unknown> }) => {
  const raw = r.headers['set-cookie'];
  return String(Array.isArray(raw) ? raw[0] : raw).split(';')[0]!;
};

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup({ ALLOW_REGISTRATION: 'true' });
});
afterAll(async () => {
  await ctx.close();
});

const GOOD = 'cavalo-azul-72-bateria';

describe('regras de senha', () => {
  it('recusa curta, comum, repetida e igual ao e-mail', () => {
    expect(passwordProblem('curta1', 'a@b.com')).toBe('too_short');
    expect(passwordProblem('1234567890', 'a@b.com')).toBe('weak');
    expect(passwordProblem('aaaaaaaaaaaa', 'a@b.com')).toBe('weak');
    expect(passwordProblem('larissa-silva-1', 'larissa.silva@x.com')).toBe(null);
    expect(passwordProblem('minha-larissa-123', 'larissa@x.com')).toBe('weak');
    expect(passwordProblem(GOOD, 'a@b.com')).toBe(null);
  });
});

describe('login com e-mail e senha', () => {
  it('cadastra, entra, e erra sempre com a mesma resposta', async () => {
    const reg = await ctx.call('POST', '/api/auth/password/register', {
      body: { email: 'pw1@example.com', displayName: 'Pw Um', password: GOOD },
    });
    expect(reg.status).toBe(201);
    const me = await ctx.call('GET', '/api/me', { cookie: cookieOf(reg) });
    expect(me.json.hasPassword).toBe(true);

    expect((await ctx.call('POST', '/api/auth/password/register', { body: { email: 'pw1@example.com', displayName: 'X', password: GOOD } })).status).toBe(409);
    expect((await ctx.call('POST', '/api/auth/password/register', { body: { email: 'pw2@example.com', displayName: 'X', password: '1234567890' } })).status).toBe(400);

    const ok = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'PW1@example.com', password: GOOD } });
    expect(ok.status).toBe(200);
    const wrong = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw1@example.com', password: 'errada-errada-1' } });
    const ghost = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'ninguem@example.com', password: GOOD } });
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(wrong.json).toEqual(ghost.json);
  });

  it('bloqueia depois de 5 erros, mesmo com a senha certa', async () => {
    await ctx.call('POST', '/api/auth/password/register', { body: { email: 'pw3@example.com', displayName: 'Tres', password: GOOD } });
    for (let i = 0; i < 5; i++) {
      await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw3@example.com', password: 'errada-errada-' + i } });
    }
    const locked = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw3@example.com', password: GOOD } });
    expect(locked.status).toBe(429);
    // o bloqueio fica no banco (sobrevive a reinício) e não guarda o e-mail em claro
    const key = createHash('sha256').update('pw3@example.com').digest('hex');
    const rows = (await ctx.owner.query('select key, fails from login_attempts where key = $1', [key])).rows as { key: string; fails: number }[];
    expect(rows).toHaveLength(1);
    expect((await ctx.owner.query("select 1 from login_attempts where key like '%@%'")).rows).toHaveLength(0);
    expect(rows[0]!.fails).toBe(5);
    // e entrar certo depois do bloqueio expirar zera a contagem
    await ctx.owner.query("update login_attempts set locked_until = now() - interval '1 minute'");
    const again = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw3@example.com', password: GOOD } });
    expect(again.status).toBe(200);
    expect((await ctx.owner.query('select 1 from login_attempts where key = $1', [key])).rows).toHaveLength(0);
  });

  it('conta só com passkey cria senha com entrada recente, troca e remove', async () => {
    const u = await ctx.newUser('pw4@example.com'); // sessão nova = entrada recente
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).json.hasPassword).toBe(false);
    expect((await ctx.call('POST', '/api/auth/password', { cookie: u.cookie, body: { password: 'curta' } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/auth/password', { cookie: u.cookie, body: { password: GOOD } })).status).toBe(200);

    // outra sessão aberta com a senha atual
    const other = await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw4@example.com', password: GOOD } });
    expect(other.status).toBe(200);

    // trocar exige a senha atual
    expect((await ctx.call('POST', '/api/auth/password', { cookie: u.cookie, body: { password: 'outra-senha-longa-9' } })).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/password', { cookie: u.cookie, body: { password: 'outra-senha-longa-9', current: GOOD } })).status).toBe(200);
    expect((await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw4@example.com', password: GOOD } })).status).toBe(401);
    expect((await ctx.call('POST', '/api/auth/password/login', { body: { email: 'pw4@example.com', password: 'outra-senha-longa-9' } })).status).toBe(200);

    // trocar derruba as outras sessões e mantém a atual
    expect((await ctx.call('GET', '/api/me', { cookie: cookieOf(other) })).status).toBe(401);
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).status).toBe(200);

    // remover exige a senha e ter passkey: sem passkey, recusa
    expect((await ctx.call('DELETE', '/api/auth/password', { cookie: u.cookie, body: { current: 'outra-senha-longa-9' } })).status).toBe(409);
    await ctx.owner.query("insert into passkey_credentials (id, user_id, public_key) values ($1, $2, $3)", ['cred-' + u.id, u.id, Buffer.from('x')]);
    expect((await ctx.call('DELETE', '/api/auth/password', { cookie: u.cookie, body: { current: 'errada-errada-9' } })).status).toBe(401);
    expect((await ctx.call('DELETE', '/api/auth/password', { cookie: u.cookie, body: { current: 'outra-senha-longa-9' } })).status).toBe(200);
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).json.hasPassword).toBe(false);
  });

  it('conta criada só com senha não pode remover a senha (ficaria sem acesso)', async () => {
    const reg = await ctx.call('POST', '/api/auth/password/register', { body: { email: 'pw5@example.com', displayName: 'Cinco', password: GOOD } });
    const del = await ctx.call('DELETE', '/api/auth/password', { cookie: cookieOf(reg), body: { current: GOOD } });
    expect(del.status).toBe(409);
  });
});

describe('perfil', () => {
  it('troca o nome de exibição e recusa nome vazio ou enorme', async () => {
    const u = await ctx.newUser('perfil@example.com');
    const ok = await ctx.call('PATCH', '/api/me', { cookie: u.cookie, body: { displayName: '  Lari Personal  ' } });
    expect(ok.status).toBe(200);
    expect(ok.json.user.displayName).toBe('Lari Personal');
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).json.user.displayName).toBe('Lari Personal');
    expect((await ctx.call('PATCH', '/api/me', { cookie: u.cookie, body: { displayName: '   ' } })).status).toBe(400);
    expect((await ctx.call('PATCH', '/api/me', { cookie: u.cookie, body: { displayName: 'x'.repeat(81) } })).status).toBe(400);
    expect((await ctx.call('PATCH', '/api/me', { body: { displayName: 'Anon' } })).status).toBe(401);
  });
});
