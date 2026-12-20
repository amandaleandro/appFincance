import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { isAllowedEndpoint, reminderText, runReminders, type Payload, type Sub } from '../src/lib/push.js';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

const sent: { sub: Sub; payload: Payload }[] = [];
let failWith: number | undefined;
const fake = async (sub: Sub, payload: Payload) => {
  if (failWith) throw Object.assign(new Error('x'), { statusCode: failWith });
  sent.push({ sub, payload });
};

let ctx: Awaited<ReturnType<typeof setup>>;
let today: string;
beforeAll(async () => {
  ctx = await setup({}, fake);
  today = todayIn(ctx.config.TIMEZONE);
});
afterAll(async () => {
  await ctx.close();
});

const FCM = 'https://fcm.googleapis.com/fcm/send/abc123';
const keys = { p256dh: 'B'.repeat(60), auth: 'a'.repeat(22) };
const at = (hour: number) => new Date(`${today}T${String(hour + 3).padStart(2, '0')}:30:00Z`); // São Paulo = UTC-3

describe('endereços de push', () => {
  it('só aceita serviços de push conhecidos, em https', () => {
    expect(isAllowedEndpoint(FCM)).toBe(true);
    expect(isAllowedEndpoint('https://web.push.apple.com/QAbc')).toBe(true);
    expect(isAllowedEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isAllowedEndpoint('http://fcm.googleapis.com/x')).toBe(false);
    expect(isAllowedEndpoint('https://evil.example.com/x')).toBe(false);
    expect(isAllowedEndpoint('https://fcm.googleapis.com.evil.com/x')).toBe(false);
    expect(isAllowedEndpoint('https://127.0.0.1/x')).toBe(false);
    expect(isAllowedEndpoint('https://user:pw@fcm.googleapis.com/x')).toBe(false);
  });
  it('resume as contas no texto do aviso', () => {
    const p = reminderText({ dueCount: 5, overdueCount: 0, dueCents: 123456, names: 'A, B, C, D, E' });
    expect(p.title).toBe('5 contas vencem em breve');
    expect(p.body).toContain('A, B, C e mais 2');
    expect(p.body).toContain('1.234,56');
  });
});

describe('rotas de push', () => {
  it('chave pública estável, inscrever, trocar, listar, testar e remover', async () => {
    const u = await ctx.newUser('push1@example.com');
    const k1 = (await ctx.call('GET', '/api/push/key', { cookie: u.cookie })).json.publicKey as string;
    expect(k1.length).toBeGreaterThan(40);
    expect((await ctx.call('GET', '/api/push/key', { cookie: u.cookie })).json.publicKey).toBe(k1);

    expect((await ctx.call('POST', '/api/push/test', { cookie: u.cookie, body: {} })).status).toBe(409);
    expect((await ctx.call('POST', '/api/push/subscribe', { cookie: u.cookie, body: { endpoint: 'https://evil.example.com/x', keys } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/push/subscribe', { cookie: u.cookie, body: { endpoint: FCM, keys } })).status).toBe(200);
    expect((await ctx.call('POST', '/api/push/subscribe', { cookie: u.cookie, body: { endpoint: FCM, keys } })).status).toBe(200);
    expect((await ctx.call('GET', '/api/push/status', { cookie: u.cookie })).json.devices).toBe(1);

    sent.length = 0;
    expect((await ctx.call('POST', '/api/push/test', { cookie: u.cookie, body: {} })).json.sent).toBe(1);
    expect(sent[0]!.payload.title).toBe('Tudo certo!');

    await ctx.call('DELETE', '/api/push/subscribe', { cookie: u.cookie, body: { endpoint: FCM } });
    expect((await ctx.call('GET', '/api/push/status', { cookie: u.cookie })).json.devices).toBe(0);
    expect((await ctx.call('GET', '/api/push/key')).status).toBe(401);
  });
});

describe('lembretes', () => {
  async function userWithBill(email: string, endpoint: string, name: string, dueOn = today, direction = 'payable') {
    const u = await ctx.newUser(email);
    await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name, direction, schedule: { mode: 'equal', totalCents: 15000, count: 1, firstDueOn: dueOn } },
    });
    await ctx.call('POST', '/api/push/subscribe', { cookie: u.cookie, body: { endpoint, keys } });
    return u;
  }

  it('avisa quem tem conta vencendo, depois das 9h, uma vez por dia', async () => {
    await ctx.owner.query('truncate push_subscriptions, push_sent');
    sent.length = 0;
    failWith = undefined;
    await userWithBill('rem1@example.com', FCM + '/1', 'Luz');
    await userWithBill('rem2@example.com', FCM + '/2', 'Receber coisa', today, 'receivable'); // a receber não avisa
    await userWithBill('rem3@example.com', FCM + '/3', 'Longe', '2099-01-01'); // longe não avisa

    expect((await runReminders(ctx.database, { timezone: ctx.config.TIMEZONE, send: fake, now: at(8) })).notified).toBe(0); // cedo demais
    expect((await runReminders(ctx.database, { timezone: ctx.config.TIMEZONE, send: fake, now: at(10) })).notified).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.sub.endpoint).toBe(FCM + '/1');
    expect(sent[0]!.payload.body).toContain('Luz');
    expect((await runReminders(ctx.database, { timezone: ctx.config.TIMEZONE, send: fake, now: at(15) })).notified).toBe(0); // já avisou hoje
  });

  it('apaga o aparelho que o serviço de push diz que não existe mais', async () => {
    await ctx.owner.query('truncate push_subscriptions, push_sent');
    const u = await userWithBill('rem4@example.com', FCM + '/gone', 'Agua');
    failWith = 410;
    const r = await runReminders(ctx.database, { timezone: ctx.config.TIMEZONE, send: fake, now: at(10) });
    failWith = undefined;
    expect(r.notified).toBe(0);
    expect((await ctx.call('GET', '/api/push/status', { cookie: u.cookie })).json.devices).toBe(0);
  });
});
