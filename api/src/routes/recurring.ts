import { and, eq, gte, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { contracts, transactions } from '../db/schema.js';
import { normalizeText } from '../lib/categorize.js';
import { todayIn } from '../lib/dates.js';

/** Nome sem números e sem sobras, para "Netflix 12/10" e "NETFLIX" caírem no mesmo grupo. */
const nameKey = (s: string) =>
  normalizeText(s)
    .replace(/\d+/g, ' ')
    .replace(/\b(compra|pagamento|pix|debito|credito|transferencia|enviada|recebida|de|do|da|em)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const median = (n: number[]) => {
  const s = [...n].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
};

export async function recurringRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  /**
   * Gastos e entradas que aparecem em 3 meses ou mais, com valor parecido, e que ainda não estão
   * na Agenda. Só sugere: criar é decisão da pessoa.
   */
  app.get('/api/recurring-suggestions', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    const [y, m] = today.split('-').map(Number) as [number, number];
    const start = new Date(Date.UTC(y, m - 7, 1)).toISOString().slice(0, 10);
    const thisMonth = today.slice(0, 7);
    const prevMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);

    return withUser(req.userId, async (tx) => {
      const rows = await tx
        .select({
          description: transactions.description,
          kind: transactions.kind,
          cents: transactions.amountCents,
          on: transactions.occurredOn,
          categoryId: transactions.categoryId,
        })
        .from(transactions)
        .where(and(gte(transactions.occurredOn, start), inArray(transactions.source, ['manual', 'import'])));
      const active = await tx.select({ name: contracts.name }).from(contracts).where(eq(contracts.status, 'active'));
      const inAgenda = active.map((c) => nameKey(c.name)).filter((k) => k.length >= 3);

      const groups = new Map<string, typeof rows>();
      for (const r of rows) {
        const key = nameKey(r.description ?? '');
        if (key.length < 3) continue;
        const g = `${r.kind}|${key}`;
        groups.set(g, [...(groups.get(g) ?? []), r]);
      }

      const items = [];
      for (const [g, list] of groups) {
        const key = g.split('|')[1]!;
        if (inAgenda.some((a) => a === key || key.includes(a) || a.includes(key))) continue;
        const byMonth = new Map<string, (typeof rows)[number]>();
        for (const r of list.sort((a, b) => a.on.localeCompare(b.on))) byMonth.set(r.on.slice(0, 7), r);
        const months = [...byMonth.keys()];
        if (months.length < 3) continue;
        const last = months[months.length - 1]!;
        if (last !== thisMonth && last !== prevMonth) continue; // parou de repetir
        const typical = median([...byMonth.values()].map((r) => r.cents));
        const close = [...byMonth.values()].filter((r) => Math.abs(r.cents - typical) <= typical * 0.15);
        if (close.length < 3) continue;
        const latest = byMonth.get(last)!;
        items.push({
          name: (latest.description ?? key).slice(0, 80),
          kind: latest.kind,
          amountCents: typical,
          months: close.length,
          lastOn: latest.on,
          day: Number(latest.on.slice(8, 10)),
          categoryId: latest.categoryId,
        });
      }
      items.sort((a, b) => b.months - a.months || b.amountCents - a.amountCents);
      return { items: items.slice(0, 5) };
    });
  });
}
