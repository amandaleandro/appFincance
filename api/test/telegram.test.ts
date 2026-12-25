import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

const SECRET = 'segredo_do_webhook_1234567890';
const sent: { chat: number; text: string }[] = [];
let ctx: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  ctx = await setup(
    { TELEGRAM_BOT_TOKEN: '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', TELEGRAM_WEBHOOK_SECRET: SECRET, TELEGRAM_BOT_USERNAME: 'financas_teste_bot' },
    undefined,
    async (chat, text) => {
      sent.push({ chat, text });
    },
  );
});
afterAll(async () => {
  await ctx.app.close();
});

let uid = 1000;
async function hook(chat: number, text: string, opts: { secret?: string; type?: string } = {}) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/telegram/webhook',
    headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': opts.secret ?? SECRET },
    payload: JSON.stringify({ update_id: uid++, message: { chat: { id: chat, type: opts.type ?? 'private' }, text } }),
  });
  return res;
}
const last = () => sent[sent.length - 1]!.text;
const month = () => new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
const listTx = async (cookie: string, q?: string) => {
  const items = (await ctx.call('GET', `/api/transactions?month=${month()}`, { cookie })).json.items as { description: string; amountCents: number; kind: string }[];
  return q ? items.filter((i) => i.description.toLowerCase().includes(q.toLowerCase())) : items;
};

async function linked(email: string, chat: number) {
  const u = await ctx.newUser(email);
  await ctx.call('POST', '/api/balance', { cookie: u.cookie, body: { balanceCents: 100_00 } });
  const { code } = (await ctx.call('POST', '/api/telegram/link-code', { cookie: u.cookie })).json;
  await hook(chat, `/start ${code}`);
  return { u, code };
}

describe('bot do Telegram', () => {
  it('webhook recusa quem não tem o segredo e ignora grupos', async () => {
    expect((await hook(1, 'oi', { secret: 'errado_errado_errado_errado' })).statusCode).toBe(404);
    const n = sent.length;
    expect((await hook(1, 'oi', { type: 'group' })).statusCode).toBe(200);
    expect(sent.length).toBe(n);
  });

  it('conecta com o código, anota gasto e ganho, e responde saldo e resumo', async () => {
    const { u } = await linked('t1@example.com', 5001);
    expect(last()).toContain('Conectado');
    await hook(5001, 'gastei 35,90 no mercado');
    expect(last()).toContain('Gasto anotado: R$ 35,90');
    await hook(5001, 'recebi 250 aula');
    expect(last()).toContain('Ganho anotado: R$ 250,00');
    await hook(5001, 'saldo');
    expect(last()).toBe('Você tem R$ 314,10 agora.');
    await hook(5001, 'resumo');
    expect(last()).toContain('entrou R$ 250,00 e saiu R$ 35,90');
    const items = await listTx(u.cookie, 'Mercado');
    expect(items[0]).toMatchObject({ amountCents: 35_90, kind: 'expense' });
  });

  it('desfazer apaga só o último que o bot anotou', async () => {
    const { u } = await linked('t2@example.com', 5002);
    const wallet = (await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json.items[0].id;
    const today = new Date().toLocaleDateString('sv', { timeZone: 'America/Sao_Paulo' });
    await ctx.call('POST', '/api/transactions', { cookie: u.cookie, body: { walletId: wallet, kind: 'expense', amountCents: 10_00, occurredOn: today, description: 'Manual' } });
    await hook(5002, '20 pizza');
    await hook(5002, 'desfazer');
    expect(last()).toContain('Apaguei: Pizza');
    await hook(5002, 'desfazer');
    expect(last()).toContain('Não achei nada');
    expect((await listTx(u.cookie, 'Manual'))).toHaveLength(1);
  });

  it('quem não conectou não anota nada; código errado e código reaproveitado não funcionam', async () => {
    await hook(5003, 'gastei 10 teste');
    expect(last()).toContain('Ainda não conheço você');
    await hook(5003, '/start ZZZZ9999');
    expect(last()).toContain('não é válido');
    const { code } = await linked('t3@example.com', 5004);
    await hook(5005, `/start ${code}`);
    expect(last()).toContain('não é válido');
  });

  it('mensagem repetida pelo Telegram (mesmo update) não duplica', async () => {
    const { u } = await linked('t4@example.com', 5006);
    const body = JSON.stringify({ update_id: 777001, message: { chat: { id: 5006, type: 'private' }, text: '15 cafe' } });
    for (let i = 0; i < 2; i++) await ctx.app.inject({ method: 'POST', url: '/api/telegram/webhook', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET }, payload: body });
    expect(last()).toContain('já anotei');
    expect((await listTx(u.cookie, 'Cafe'))).toHaveLength(1);
  });

  it('o chat de um usuário nunca mexe nos dados de outro; desconectar corta o acesso', async () => {
    const a = await linked('t5@example.com', 5007);
    const b = await linked('t6@example.com', 5008);
    await hook(5007, '99 segredo');
    expect((await listTx(b.u.cookie, 'Segredo'))).toHaveLength(0);
    expect((await ctx.call('DELETE', '/api/telegram', { cookie: a.u.cookie })).status).toBe(204);
    await hook(5007, '5 teste');
    expect(last()).toContain('Ainda não conheço você');
  });

  it('o app mostra o estado e exige sessão para gerar código', async () => {
    expect((await ctx.call('POST', '/api/telegram/link-code')).status).toBe(401);
    const u = await ctx.newUser('t7@example.com');
    const st = (await ctx.call('GET', '/api/telegram', { cookie: u.cookie })).json;
    expect(st).toMatchObject({ available: true, linked: false });
  });
});

describe('bot desligado', () => {
  it('sem token o webhook não existe', async () => {
    const off = await setup();
    const res = await off.app.inject({ method: 'POST', url: '/api/telegram/webhook', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(res.statusCode).toBe(404);
    await off.app.close();
  });
});
