import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildIcs } from '../src/routes/calendar.js';
import { todayIn } from '../src/lib/dates.js';
import { setup } from './helpers.js';

let ctx: Awaited<ReturnType<typeof setup>>;
let today: string;
beforeAll(async () => {
  ctx = await setup();
  today = todayIn(ctx.config.TIMEZONE);
});
afterAll(async () => {
  await ctx.close();
});

describe('buildIcs', () => {
  it('gera eventos de dia inteiro, escapa texto e dobra linhas longas', () => {
    const ics = buildIcs(
      [{ id: 'a1', name: 'Internet, casa; "fibra" ' + 'x'.repeat(90), direction: 'payable', dueOn: '2026-12-31', amountCents: 12990, number: 2, total: 12 }],
      new Date('2026-12-19T12:00:00Z'),
    );
    expect(ics).toContain('BEGIN:VCALENDAR\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261231');
    expect(ics).toContain('DTEND;VALUE=DATE:20270101');
    expect(ics).toContain('Pagar: Internet\\, casa\\;');
    expect(ics).toContain('(2/12)');
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });
});

describe('link do calendário', () => {
  it('gera, serve só com o código certo, troca e revoga', async () => {
    const u = await ctx.newUser('cal1@example.com');
    await ctx.call('POST', '/api/contracts', {
      cookie: u.cookie,
      body: { name: 'Aluguel', direction: 'payable', schedule: { mode: 'equal', totalCents: 240000, count: 2, firstDueOn: today } },
    });
    expect((await ctx.call('GET', '/api/calendar-link', { cookie: u.cookie })).json.active).toBe(false);

    const made = await ctx.call('POST', '/api/calendar-link', { cookie: u.cookie, body: {} });
    const path = made.json.path as string;
    expect(path).toMatch(/^\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);

    const feed = await ctx.call('GET', path);
    expect(feed.status).toBe(200);
    expect(feed.body).toContain('SUMMARY:Pagar: Aluguel');

    expect((await ctx.call('GET', '/api/calendar/' + 'a'.repeat(43) + '.ics')).status).toBe(404);
    expect((await ctx.call('GET', '/api/calendar/curto.ics')).status).toBe(404);

    const again = await ctx.call('POST', '/api/calendar-link', { cookie: u.cookie, body: {} });
    expect((await ctx.call('GET', path)).status).toBe(404);
    expect((await ctx.call('GET', again.json.path as string)).status).toBe(200);

    await ctx.call('DELETE', '/api/calendar-link', { cookie: u.cookie });
    expect((await ctx.call('GET', again.json.path as string)).status).toBe(404);
  });

  it('cada link mostra só os dados da própria pessoa e a gestão exige login', async () => {
    const a = await ctx.newUser('cal2@example.com');
    const b = await ctx.newUser('cal3@example.com');
    await ctx.call('POST', '/api/contracts', { cookie: a.cookie, body: { name: 'SoDaAna', direction: 'payable', schedule: { mode: 'equal', totalCents: 1000, count: 1, firstDueOn: today } } });
    const pb = (await ctx.call('POST', '/api/calendar-link', { cookie: b.cookie, body: {} })).json.path as string;
    expect((await ctx.call('GET', pb)).body).not.toContain('SoDaAna');
    expect((await ctx.call('POST', '/api/calendar-link', { body: {} })).status).toBe(401);
  });
});
