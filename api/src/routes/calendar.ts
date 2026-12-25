import { createHash, randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { todayIn } from '../lib/dates.js';
import { HttpError } from '../lib/http.js';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const ymd = (d: string) => d.replace(/-/g, '');
const brl = (cents: number) => `R$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Linhas do .ics com no máximo 75 bytes, como a norma pede (continuação começa com espaço). */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 74) return line;
  const out: string[] = [];
  let cur = '';
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch, 'utf8') > (out.length === 0 ? 74 : 73)) {
      out.push(cur);
      cur = ch;
    } else cur += ch;
  }
  out.push(cur);
  return out.join('\r\n ');
}

export interface CalItem {
  id: string;
  name: string;
  direction: string;
  dueOn: string;
  amountCents: number;
  number: number;
  total: number;
}

export function buildIcs(items: CalItem[], now: Date): string {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Financas//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Finanças: vencimentos', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H'];
  for (const i of items) {
    const next = new Date(`${i.dueOn}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    const pay = i.direction === 'payable';
    const parcel = i.total > 1 ? ` (${i.number}/${i.total})` : '';
    lines.push(
      'BEGIN:VEVENT',
      `UID:${i.id}@financas`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${ymd(i.dueOn)}`,
      `DTEND;VALUE=DATE:${ymd(next.toISOString().slice(0, 10))}`,
      `SUMMARY:${esc(`${pay ? 'Pagar' : 'Receber'}: ${i.name}${parcel} · ${brl(i.amountCents)}`)}`,
      `DESCRIPTION:${esc(`${pay ? 'Conta a pagar' : 'Valor a receber'} de ${brl(i.amountCents)}.`)}`,
      'TRANSP:TRANSPARENT',
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${esc(`${pay ? 'Vence hoje' : 'Para receber hoje'}: ${i.name}`)}`,
      'TRIGGER;VALUE=DURATION:PT9H',
      'END:VALARM',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export async function calendarPublicRoutes(app: FastifyInstance) {
  const { withUser, db } = app.database;

  // Endereço secreto, sem sessão: quem tem o código lê só os vencimentos (nomes e valores).
  app.get('/api/calendar/:token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) => {
    const raw = (req.params as { token: string }).token.replace(/\.ics$/i, '');
    if (!/^[A-Za-z0-9_-]{32,64}$/.test(raw)) throw new HttpError(404, 'not_found');
    const [user] = await db.select({ id: users.id }).from(users).where(eq(users.calendarTokenHash, sha(raw))).limit(1);
    if (!user) throw new HttpError(404, 'not_found');
    const today = todayIn(app.config.TIMEZONE);
    const items = await withUser(user.id, async (tx) =>
      (
        await tx.execute(sql`
          select i.id, c.name, c.direction, i.due_on::text as due_on, i.amount_cents, i.number,
            (select count(*) from installments x where x.contract_id = i.contract_id and x.status <> 'canceled') as total
          from installments i join contracts c on c.id = i.contract_id
          where i.status = 'pending' and c.status = 'active' and i.due_on >= (${today}::date - interval '30 days')
          order by i.due_on limit 500`)
      ).rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        direction: String(r.direction),
        dueOn: String(r.due_on),
        amountCents: Number(r.amount_cents),
        number: Number(r.number),
        total: Number(r.total),
      })),
    );
    reply.header('content-type', 'text/calendar; charset=utf-8').header('cache-control', 'private, max-age=900');
    return buildIcs(items, new Date());
  });
}

export async function calendarRoutes(app: FastifyInstance) {
  const { db } = app.database;

  app.get('/api/calendar-link', async (req) => {
    const [u] = await db.select({ h: users.calendarTokenHash }).from(users).where(eq(users.id, req.userId)).limit(1);
    return { active: !!u?.h };
  });

  // Gera um código novo (o antigo deixa de valer). O código só aparece agora; no banco fica só o hash.
  app.post('/api/calendar-link', async (req) => {
    const token = randomBytes(32).toString('base64url');
    await db.update(users).set({ calendarTokenHash: sha(token) }).where(eq(users.id, req.userId));
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'calendar.link.create', ip: req.ip }, req.log);
    return { path: `/api/calendar/${token}.ics` };
  });

  app.delete('/api/calendar-link', async (req) => {
    await db.update(users).set({ calendarTokenHash: null }).where(eq(users.id, req.userId));
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'calendar.link.revoke', ip: req.ip }, req.log);
    return { ok: true };
  });
}
