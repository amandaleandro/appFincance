import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

async function seedData(cookie: string) {
  const wallets = (await ctx.call('GET', '/api/wallets', { cookie })).json.items;
  const walletId = wallets[0].id;
  await ctx.call('POST', '/api/transactions', {
    cookie,
    body: { walletId, kind: 'expense', amountCents: 1234, occurredOn: '2026-12-10', description: '=SOMA(A1)' },
  });
  return walletId as string;
}

describe('conta: exportar e apagar', () => {
  it('exporta JSON só com os dados de quem pediu', async () => {
    const a = await ctx.newUser('a@x.com');
    const b = await ctx.newUser('b@x.com');
    await seedData(a.cookie);
    await seedData(b.cookie);
    const res = await ctx.call('GET', '/api/export', { cookie: a.cookie });
    expect(res.status).toBe(200);
    expect(res.json.account.email).toBe('a@x.com');
    expect(res.json.transactions).toHaveLength(1);
    expect(res.json.wallets.length).toBeGreaterThan(0);
  });

  it('exporta CSV e neutraliza fórmula', async () => {
    const u = await ctx.newUser('csv@x.com');
    await seedData(u.cookie);
    const res = await ctx.call('GET', '/api/export?format=csv', { cookie: u.cookie });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.body).toContain("-12,34");
    expect(res.body).toContain("'=SOMA(A1)");
  });

  it('exige login para exportar e para apagar', async () => {
    expect((await ctx.call('GET', '/api/export')).status).toBe(401);
    expect((await ctx.call('DELETE', '/api/me', { body: { confirm: 'APAGAR' } })).status).toBe(401);
  });

  it('só apaga com a confirmação certa', async () => {
    const u = await ctx.newUser('conf@x.com');
    expect((await ctx.call('DELETE', '/api/me', { cookie: u.cookie, body: {} })).status).toBe(400);
    expect((await ctx.call('DELETE', '/api/me', { cookie: u.cookie, body: { confirm: 'apagar' } })).status).toBe(400);
    expect((await ctx.call('GET', '/api/me', { cookie: u.cookie })).status).toBe(200);
  });

  it('apaga a conta e todos os dados, sem mexer na dos outros', async () => {
    const gone = await ctx.newUser('gone@x.com');
    const stay = await ctx.newUser('stay@x.com');
    await seedData(gone.cookie);
    await seedData(stay.cookie);
    const del = await ctx.call('DELETE', '/api/me', { cookie: gone.cookie, body: { confirm: 'APAGAR' } });
    expect(del.status).toBe(204);
    expect((await ctx.call('GET', '/api/me', { cookie: gone.cookie })).status).toBe(401);
    const left = await ctx.owner.query('select count(*)::int as n from transactions where user_id = $1', [gone.id]);
    expect(left.rows[0].n).toBe(0);
    const users = await ctx.owner.query('select count(*)::int as n from users where id = $1', [gone.id]);
    expect(users.rows[0].n).toBe(0);
    const mine = await ctx.call('GET', '/api/export', { cookie: stay.cookie });
    expect(mine.json.transactions).toHaveLength(1);
    const audit = await ctx.owner.query("select count(*)::int as n from audit_log where action = 'account.deleted' and user_id = $1", [gone.id]);
    expect(audit.rows[0].n).toBe(1);
  });
});
