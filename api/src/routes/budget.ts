import { and, eq } from 'drizzle-orm';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { budgets, categories, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { addMonths, monthBounds, todayIn } from '../lib/dates.js';
import { centsSchema, HttpError, monthSchema, uuidSchema } from '../lib/http.js';
import { dailyBudget } from '../lib/planning.js';

type Row = Record<string, string | number | null>;
const num = (v: string | number | null | undefined) => Number(v ?? 0);

/** Fragmento SQL do que entra nas contas: as duas carteiras ('all') ou só a Pessoal. Usa o alias `w`. */
export async function scopeFilter(tx: Tx, userId: string) {
  const [u] = await tx.select({ scope: users.planningScope }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.scope === 'personal' ? sql`w.kind = 'personal'` : sql`true`;
}

/**
 * Média mensal das carteiras no escopo escolhido nos 3 meses fechados antes do atual.
 * Divide pelos meses que têm algum lançamento (não por 3), para quem começou há pouco não ficar subestimado.
 */
export async function spendingAverages(tx: Tx, userId: string, today: string) {
  const scope = await scopeFilter(tx, userId);
  const thisMonth = `${today.slice(0, 7)}-01`;
  const from = addMonths(thisMonth, -3);
  const rows = (
    await tx.execute(sql`
      select to_char(t.occurred_on, 'YYYY-MM') as month, t.kind, t.category_id, sum(t.amount_cents) as cents
      from transactions t join wallets w on w.id = t.wallet_id
      where ${scope} and t.occurred_on >= ${from}::date and t.occurred_on < ${thisMonth}::date
      group by 1, 2, 3`)
  ).rows as Row[];
  const months = new Set(rows.map((r) => String(r.month)));
  const basis = months.size;
  const byCategory = new Map<string, number>();
  for (const r of rows) {
    if (r.kind !== 'expense' || r.category_id === null) continue;
    const id = String(r.category_id);
    byCategory.set(id, (byCategory.get(id) ?? 0) + num(r.cents));
  }
  const sum = (kind: string) => rows.filter((r) => r.kind === kind).reduce((a, r) => a + num(r.cents), 0);
  return {
    basisMonths: basis,
    avgIncomeCents: basis ? Math.round(sum('income') / basis) : 0,
    avgExpenseCents: basis ? Math.round(sum('expense') / basis) : 0,
    byCategory,
  };
}

export async function budgetRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  // Orçamento do mês: limite x gasto por categoria (no escopo escolhido) e a cota diária.
  app.get('/api/budget', async (req) => {
    const { month } = z.object({ month: monthSchema }).parse(req.query);
    const { from, to } = monthBounds(month);
    const today = todayIn(app.config.TIMEZONE);
    const isCurrentMonth = today.slice(0, 7) === month;

    return withUser(req.userId, async (tx) => {
      const scope = await scopeFilter(tx, req.userId);
      const cats = (
        await tx.execute(sql`
          select c.id, c.name, b.limit_cents,
            coalesce(sum(t.amount_cents) filter (
              where t.occurred_on >= ${from}::date and t.occurred_on < ${to}::date), 0) as spent
          from categories c
          left join budgets b on b.category_id = c.id
          left join (
            select t.* from transactions t join wallets w on w.id = t.wallet_id
            where ${scope} and t.kind = 'expense'
          ) t on t.category_id = c.id
          where c.kind = 'expense'
          group by c.id, b.limit_cents
          order by (b.limit_cents is null), c.name`)
      ).rows as Row[];

      const totals = ((
        await tx.execute(sql`
          select
            coalesce(sum(t.amount_cents) filter (where t.occurred_on >= ${from}::date and t.occurred_on < ${to}::date), 0) as spent_month,
            coalesce(sum(t.amount_cents) filter (where t.occurred_on >= ${from}::date and t.occurred_on < ${today}::date), 0) as spent_before,
            coalesce(sum(t.amount_cents) filter (where t.occurred_on = ${today}::date), 0) as spent_today,
            coalesce(sum(t.amount_cents) filter (
              where t.category_id is null and t.occurred_on >= ${from}::date and t.occurred_on < ${to}::date), 0) as uncategorized
          from transactions t join wallets w on w.id = t.wallet_id
          where ${scope} and t.kind = 'expense'`)
      ).rows as Row[])[0] ?? {};

      const totalLimitCents = cats.reduce((a, c) => a + num(c.limit_cents), 0);
      const spentMonthCents = num(totals.spent_month);
      return {
        month,
        totalLimitCents,
        spentCents: spentMonthCents,
        uncategorizedCents: num(totals.uncategorized),
        categories: cats.map((c) => ({
          categoryId: String(c.id),
          name: String(c.name),
          limitCents: c.limit_cents === null ? null : num(c.limit_cents),
          spentCents: num(c.spent),
        })),
        daily:
          isCurrentMonth && totalLimitCents > 0
            ? dailyBudget({
                totalLimitCents,
                spentMonthCents,
                spentBeforeTodayCents: num(totals.spent_before),
                spentTodayCents: num(totals.spent_today),
                today,
              })
            : null,
      };
    });
  });

  // Sugestão de limites: média por categoria dos 3 meses fechados anteriores.
  app.get('/api/budget/suggestions', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const avg = await spendingAverages(tx, req.userId, today);
      const cats = await tx.select({ id: categories.id, name: categories.name }).from(categories).where(eq(categories.kind, 'expense'));
      return {
        basisMonths: avg.basisMonths,
        items: cats
          .map((c) => ({
            categoryId: c.id,
            name: c.name,
            avgCents: avg.basisMonths ? Math.round((avg.byCategory.get(c.id) ?? 0) / avg.basisMonths) : 0,
          }))
          .filter((i) => i.avgCents > 0)
          .sort((a, b) => b.avgCents - a.avgCents),
      };
    });
  });

  app.put('/api/budget/:categoryId', async (req) => {
    const { categoryId } = z.object({ categoryId: uuidSchema }).parse(req.params);
    const { limitCents } = z.object({ limitCents: centsSchema.min(1) }).parse(req.body);
    await withUser(req.userId, async (tx) => {
      const [cat] = await tx.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
      if (!cat) throw new HttpError(404, 'not_found');
      if (cat.kind !== 'expense') throw new HttpError(422, 'invalid_category');
      await tx
        .insert(budgets)
        .values({ userId: req.userId, categoryId, limitCents })
        .onConflictDoUpdate({ target: [budgets.userId, budgets.categoryId], set: { limitCents } });
    });
    await audit(app.database, { userId: req.userId, action: 'budget.set', entity: 'category', entityId: categoryId, ip: req.ip }, req.log);
    return { categoryId, limitCents };
  });

  app.delete('/api/budget/:categoryId', async (req, reply) => {
    const { categoryId } = z.object({ categoryId: uuidSchema }).parse(req.params);
    await withUser(req.userId, (tx) => tx.delete(budgets).where(and(eq(budgets.categoryId, categoryId))));
    await audit(app.database, { userId: req.userId, action: 'budget.clear', entity: 'category', entityId: categoryId, ip: req.ip }, req.log);
    return reply.code(204).send();
  });
}
