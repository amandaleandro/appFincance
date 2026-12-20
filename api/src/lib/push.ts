import { eq, sql } from 'drizzle-orm';
import * as webpushModule from 'web-push';
import type { Database } from '../db/client.js';
import { pushSent, pushSubscriptions } from '../db/schema.js';
import { todayIn } from './dates.js';

// web-push é CommonJS: conforme o carregador, as funções vêm no módulo ou em .default.
const webpush = ((webpushModule as unknown as { default?: typeof webpushModule }).default ?? webpushModule) as typeof webpushModule;

/** Só serviços de push conhecidos: o servidor nunca chama um endereço qualquer vindo do cliente. */
export const PUSH_HOSTS = /^(?:[a-z0-9-]+\.)*(?:googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/i;
export function isAllowedEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
}

export interface Sub {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface Payload {
  title: string;
  body: string;
  url: string;
}
export type Sender = (sub: Sub, payload: Payload) => Promise<void>;

export async function loadVapid(database: Database): Promise<{ publicKey: string; privateKey: string }> {
  const read = async () => {
    const rows = (await database.db.execute(sql`select name, value from app_secrets where name in ('vapid_public', 'vapid_private')`)).rows as {
      name: string;
      value: string;
    }[];
    const pub = rows.find((r) => r.name === 'vapid_public')?.value;
    const priv = rows.find((r) => r.name === 'vapid_private')?.value;
    return pub && priv ? { publicKey: pub, privateKey: priv } : null;
  };
  const existing = await read();
  if (existing) return existing;
  const keys = webpush.generateVAPIDKeys();
  await database.db.execute(
    sql`insert into app_secrets (name, value) values ('vapid_public', ${keys.publicKey}), ('vapid_private', ${keys.privateKey}) on conflict do nothing`,
  );
  return (await read()) ?? { publicKey: keys.publicKey, privateKey: keys.privateKey };
}

export function makeSender(vapid: { publicKey: string; privateKey: string }, origin: string): Sender {
  return async (sub, payload) => {
    await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(payload), {
      vapidDetails: { subject: origin, publicKey: vapid.publicKey, privateKey: vapid.privateKey },
      TTL: 6 * 3600,
      timeout: 10_000,
    });
  };
}

const brl = (cents: number) => `R$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function reminderText(r: { dueCount: number; overdueCount: number; dueCents: number; names: string }): Payload {
  const list = r.names.split(', ');
  const shown = list.slice(0, 3).join(', ') + (list.length > 3 ? ` e mais ${list.length - 3}` : '');
  const title = r.overdueCount > 0 ? 'Conta atrasada ou vencendo' : r.dueCount === 1 ? 'Uma conta vence em breve' : `${r.dueCount} contas vencem em breve`;
  return { title, body: `${shown}. Total ${brl(r.dueCents)}.`, url: '/' };
}

/** Roda a cada poucos minutos. Só avisa a partir das 9h (no fuso do app) e uma vez por dia por pessoa. */
export async function runReminders(
  database: Database,
  opts: { timezone: string; send: Sender; now?: Date; log?: { warn: (o: object, m: string) => void } },
): Promise<{ notified: number }> {
  const now = opts.now ?? new Date();
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hour12: false, timeZone: opts.timezone }).format(now));
  if (hour < 9 || hour >= 21) return { notified: 0 };
  const today = todayIn(opts.timezone, now);
  const rows = (await database.db.execute(sql`select * from push_due_targets(${today}::date)`)).rows as Record<string, unknown>[];

  const byUser = new Map<string, Record<string, unknown>[]>();
  for (const r of rows) byUser.set(String(r.user_id), [...(byUser.get(String(r.user_id)) ?? []), r]);

  let notified = 0;
  for (const [userId, subs] of byUser) {
    const first = subs[0]!;
    const payload = reminderText({
      dueCount: Number(first.due_count),
      overdueCount: Number(first.overdue_count),
      dueCents: Number(first.due_cents),
      names: String(first.names),
    });
    let ok = false;
    for (const s of subs) {
      try {
        await opts.send({ endpoint: String(s.endpoint), p256dh: String(s.p256dh), auth: String(s.auth) }, payload);
        ok = true;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          await database.withUser(userId, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, String(s.endpoint))));
        } else opts.log?.warn({ status }, 'falha ao enviar lembrete');
      }
    }
    if (ok) {
      await database.withUser(userId, (tx) => tx.insert(pushSent).values({ userId, sentOn: today }).onConflictDoNothing());
      notified++;
    }
  }
  return { notified };
}
