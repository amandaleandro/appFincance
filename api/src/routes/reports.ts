import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { categories } from '../db/schema.js';
import { addDays, daysBetween, todayIn } from '../lib/dates.js';
import { dateSchema, HttpError } from '../lib/http.js';

const MAX_DAYS = 3700;
const query = z.object({ from: dateSchema, to: dateSchema });

type Row = Record<string, string | number | null>;
const num = (v: unknown) => Number(v ?? 0);

/** Soma de entradas e saídas de um intervalo fechado [from, to]. */
async function totalsOf(tx: { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> }, from: string, to: string) {
  const r = ((await tx.execute(sql`
    select
      coalesce(sum(amount_cents) filter (where kind = 'income'), 0) as income,
      coalesce(sum(amount_cents) filter (where kind = 'expense'), 0) as expense
    from transactions where occurred_on >= ${from}::date and occurred_on <= ${to}::date`)).rows as Row[])[0];
  const incomeCents = num(r?.income);
  const expenseCents = num(r?.expense);
  return { incomeCents, expenseCents, netCents: incomeCents - expenseCents };
}

export async function reportRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/reports', async (req) => {
    const { from, to } = query.parse(req.query);
    if (from > to) throw new HttpError(400, 'validation');
    const days = daysBetween(from, to) + 1;
    if (days > MAX_DAYS) throw new HttpError(400, 'validation');
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(days - 1));

    return withUser(req.userId, async (tx) => {
      const totals = await totalsOf(tx, from, to);
      const previous = await totalsOf(tx, prevFrom, prevTo);

      const monthRows = (await tx.execute(sql`
        select to_char(occurred_on, 'YYYY-MM') as month,
          coalesce(sum(amount_cents) filter (where kind = 'income'), 0) as income,
          coalesce(sum(amount_cents) filter (where kind = 'expense'), 0) as expense
        from transactions where occurred_on >= ${from}::date and occurred_on <= ${to}::date
        group by 1 order by 1`)).rows as Row[];
      const byMonth = monthRows.map((r) => ({ month: String(r.month), incomeCents: num(r.income), expenseCents: num(r.expense) }));

      const cats = await tx.select({ id: categories.id, name: categories.name, parentId: categories.parentId }).from(categories);
      const catRows = (await tx.execute(sql`
        select kind, category_id, sum(amount_cents) as cents
        from transactions where occurred_on >= ${from}::date and occurred_on <= ${to}::date
        group by kind, category_id`)).rows as Row[];

      type Node = { id: string | null; name: string; cents: number; children: Map<string, { id: string; name: string; cents: number }> };
      const roll = (kind: 'income' | 'expense') => {
        const roots = new Map<string, Node>();
        for (const r of catRows.filter((x) => x.kind === kind)) {
          const cents = num(r.cents);
          const cat = cats.find((c) => c.id === r.category_id);
          const root = cat ? (cat.parentId ? cats.find((c) => c.id === cat.parentId) ?? cat : cat) : undefined;
          const key = root?.id ?? 'none';
          const node = roots.get(key) ?? { id: root?.id ?? null, name: root?.name ?? 'Sem categoria', cents: 0, children: new Map() };
          node.cents += cents;
          if (cat && root && cat.id !== root.id) {
            const ch = node.children.get(cat.id) ?? { id: cat.id, name: cat.name, cents: 0 };
            ch.cents += cents;
            node.children.set(cat.id, ch);
          }
          roots.set(key, node);
        }
        const total = [...roots.values()].reduce((a, n) => a + n.cents, 0);
        return [...roots.values()]
          .sort((a, b) => b.cents - a.cents)
          .map((n) => ({
            categoryId: n.id,
            name: n.name,
            cents: n.cents,
            sharePct: total > 0 ? Math.round((n.cents / total) * 100) : 0,
            children: [...n.children.values()].sort((a, b) => b.cents - a.cents),
          }));
      };
      const expenseByCategory = roll('expense');
      const incomeByCategory = roll('income');

      const top = (await tx.execute(sql`
        select occurred_on, description, amount_cents from transactions
        where kind = 'expense' and occurred_on >= ${from}::date and occurred_on <= ${to}::date
        order by amount_cents desc, occurred_on desc limit 5`)).rows as Row[];

      const sumOf = (list: typeof expenseByCategory, name: string) => list.find((c) => c.name === name)?.cents ?? 0;
      const yields =
        incomeByCategory.flatMap((c) => c.children).find((c) => c.name === 'Rendimentos')?.cents ?? sumOf(incomeByCategory, 'Rendimentos');

      return {
        from,
        to,
        days,
        today: todayIn(app.config.TIMEZONE),
        totals,
        previous: { from: prevFrom, to: prevTo, ...previous },
        byMonth,
        expenseByCategory,
        incomeByCategory,
        topExpenses: top.map((r) => ({ date: String(r.occurred_on).slice(0, 10), description: String(r.description ?? ''), cents: num(r.amount_cents) })),
        // Só um apoio para separar os números na hora de declarar; não é orientação fiscal.
        tax: { healthCents: sumOf(expenseByCategory, 'Saúde'), educationCents: sumOf(expenseByCategory, 'Educação'), yieldsCents: yields },
      };
    });
  });
}
