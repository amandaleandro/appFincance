import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

const TOKEN = 'token_de_metricas_1234567890_abcd';
let ctx: Awaited<ReturnType<typeof setup>>;
let off: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup({ METRICS_TOKEN: TOKEN });
});
afterAll(async () => {
  await ctx.app.close();
  if (off) await off.app.close();
});
const get = (token?: string) => ctx.app.inject({ method: 'GET', url: '/metrics', headers: token ? { authorization: `Bearer ${token}` } : {} });

describe('/metrics', () => {
  it('recusa sem o token certo e responde 404 (não revela que existe)', async () => {
    expect((await get()).statusCode).toBe(404);
    expect((await get('errado_errado_errado_errado_1')).statusCode).toBe(404);
  });

  it('com o token mostra números operacionais, sem dados de ninguém', async () => {
    const u = await ctx.newUser('metrics-user@example.com');
    await ctx.call('GET', '/api/accounts', { cookie: u.cookie });
    await ctx.call('GET', '/api/accounts');
    const res = await get(TOKEN);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('appfin_http_requests_total{method="GET",route="/api/accounts",status="200"}');
    expect(res.body).toContain('status="401"');
    expect(res.body).toContain('appfin_db_up 1');
    expect(res.body).not.toContain('metrics-user@example.com');
    expect(res.body).not.toContain(u.id);
  });

  it('sem METRICS_TOKEN a rota não existe', async () => {
    off = await setup();
    const res = await off.app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(404);
  });
});
