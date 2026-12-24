import { and, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { accounts, budgets, categories, entries } from '../db/schema.js';
import { addMonths, monthBounds, todayIn } from '../lib/dates.js';
import { centsSchema, dateSchema, HttpError, idParams, monthSchema, uuidSchema } from '../lib/http.js';
import { dailyBudget, monthlyNeeded, monthsLeft } from '../lib/planning.js';
import { brl, plural } from '../lib/words.js';

type Row = Record<string, string | number | null>;
const num = (v: string | number | null | undefined) => Number(v ?? 0);

/** Contas onde o dinheiro é gasto de verdade. Meta e investimento guardam; não entram no orçamento. */
const SPENDING = sql`a.kind in ('checking', 'cash', 'card', 'benefit')`;

type Status = 'none' | 'ok' | 'warning' | 'over';
function limitStatus(spent: number, limit: number | null): Status {
  if (limit === null) return 'none';
  if (spent > limit) return 'over';
  return spent >= limit * 0.8 ? 'warning' : 'ok';
}
function limitMessage(spent: number, limit: number | null): string {
  if (limit === null) return spent > 0 ? `Você gastou ${brl(spent)}. Defina um limite para acompanhar.` : 'Sem limite definido.';
  if (spent > limit) return `Passou ${brl(spent - limit)} do limite.`;
  const pct = Math.round((spent / limit) * 100);
  if (spent >= limit * 0.8) return `Atenção: já usou ${pct}% do limite. Restam ${brl(limit - spent)}.`;
  return `Dentro do limite. Ainda pode gastar ${brl(limit - spent)}.`;
}

/** Saldo de uma conta: saldo inicial mais as movimentações. */
async function balanceOf(tx: Tx, accountId: string): Promise<number> {
  const r = (
    await tx.execute(sql`select a.opening_cents + coalesce((select sum(e.amount_cents) from entries e where e.account_id = a.id), 0) as bal from accounts a where a.id = ${accountId}`)
  ).rows as Row[];
  if (!r[0]) throw new HttpError(404, 'account_not_found');
  return num(r[0].bal);
}

async function moveMoney(tx: Tx, userId: string, a: { from: string; to: string; cents: number; on: string; note: string }) {
  const found = await tx.select({ id: accounts.id }).from(accounts).where(sql`${accounts.id} in (${a.from}, ${a.to})`);
  if (found.length !== 2) throw new HttpError(404, 'account_not_found');
  const transferId = crypto.randomUUID();
  await tx.insert(entries).values([
    { userId, accountId: a.from, occurredOn: a.on, amountCents: -a.cents, kind: 'transfer', transferId, description: a.note },
    { userId, accountId: a.to, occurredOn: a.on, amountCents: a.cents, kind: 'transfer', transferId, description: a.note },
  ]);
  return transferId;
}

export async function v2PlanRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  // ------------------------------------------------------------------ orçamento

  app.get('/api/v2/budget', async (req) => {
    const { month } = z.object({ month: monthSchema }).parse(req.query);
    const { from, to } = monthBounds(month);
    const today = todayIn(app.config.TIMEZONE);
    const isCurrentMonth = today.slice(0, 7) === month;
    return withUser(req.userId, async (tx) => {
      const cats = (
        await tx.execute(sql`
          select c.id, c.name, b.limit_cents,
            coalesce(sum(-e.amount_cents) filter (where e.occurred_on >= ${from}::date and e.occurred_on < ${to}::date), 0) as spent
          from categories c
          left join budgets b on b.category_id = c.id
          left join (
            select e.*, coalesce(ec.parent_id, ec.id) as root_id
            from entries e join accounts a on a.id = e.account_id
            left join categories ec on ec.id = e.category_id
            where e.kind = 'normal' and e.amount_cents < 0 and ${SPENDING}
          ) e on e.root_id = c.id
          where c.kind = 'expense' and c.parent_id is null
          group by c.id, b.limit_cents
          order by (b.limit_cents is null), c.name`)
      ).rows as Row[];
      const t = ((
        await tx.execute(sql`
          select
            coalesce(sum(-e.amount_cents) filter (where e.occurred_on >= ${from}::date and e.occurred_on < ${to}::date), 0) as spent_month,
            coalesce(sum(-e.amount_cents) filter (where e.occurred_on >= ${from}::date and e.occurred_on < ${today}::date), 0) as spent_before,
            coalesce(sum(-e.amount_cents) filter (where e.occurred_on = ${today}::date), 0) as spent_today,
            coalesce(sum(-e.amount_cents) filter (where e.category_id is null and e.occurred_on >= ${from}::date and e.occurred_on < ${to}::date), 0) as uncategorized
          from entries e join accounts a on a.id = e.account_id
          where e.kind = 'normal' and e.amount_cents < 0 and ${SPENDING}`)
      ).rows as Row[])[0] ?? {};

      const totalLimitCents = cats.reduce((s, c) => s + num(c.limit_cents), 0);
      const spentCents = num(t.spent_month);
      const daily =
        isCurrentMonth && totalLimitCents > 0
          ? dailyBudget({ totalLimitCents, spentMonthCents: spentCents, spentBeforeTodayCents: num(t.spent_before), spentTodayCents: num(t.spent_today), today })
          : null;
      return {
        month,
        totalLimitCents,
        spentCents,
        uncategorizedCents: num(t.uncategorized),
        summary:
          totalLimitCents === 0
            ? 'Defina um limite por categoria para ver quanto pode gastar por dia.'
            : spentCents > totalLimitCents
              ? `Você passou ${brl(spentCents - totalLimitCents)} do total planejado para o mês.`
              : `Você gastou ${brl(spentCents)} de ${brl(totalLimitCents)} planejados.`,
        categories: cats.map((c) => {
          const limit = c.limit_cents === null ? null : num(c.limit_cents);
          const spent = num(c.spent);
          return {
            categoryId: String(c.id),
            name: String(c.name),
            limitCents: limit,
            spentCents: spent,
            percent: limit ? Math.round((spent / limit) * 100) : null,
            status: limitStatus(spent, limit),
            message: limitMessage(spent, limit),
          };
        }),
        daily: daily && {
          ...daily,
          message:
            daily.availableTodayCents < 0
              ? `Hoje você já passou ${brl(-daily.availableTodayCents)} da sua cota.`
              : `Hoje você pode gastar ${brl(daily.availableTodayCents)}. Restam ${plural(daily.daysLeft, 'dia', 'dias')} no mês.`,
        },
      };
    });
  });

  app.put('/api/v2/budget/:categoryId', async (req) => {
    const { categoryId } = z.object({ categoryId: uuidSchema }).parse(req.params);
    const { limitCents } = z.object({ limitCents: centsSchema.positive() }).parse(req.body);
    return withUser(req.userId, async (tx) => {
      const [cat] = await tx.select().from(categories).where(eq(categories.id, categoryId));
      if (!cat || cat.kind !== 'expense' || cat.parentId) throw new HttpError(404, 'category_not_found');
      const upd = await tx.update(budgets).set({ limitCents }).where(eq(budgets.categoryId, categoryId)).returning({ id: budgets.id });
      if (upd.length === 0) await tx.insert(budgets).values({ userId: req.userId, categoryId, limitCents });
      return { ok: true };
    });
  });

  app.delete('/api/v2/budget/:categoryId', async (req, reply) => {
    const { categoryId } = z.object({ categoryId: uuidSchema }).parse(req.params);
    await withUser(req.userId, (tx) => tx.delete(budgets).where(eq(budgets.categoryId, categoryId)));
    return reply.code(204).send();
  });

  /** Sugestão: média dos últimos 3 meses fechados (divide só pelos meses que têm gasto). */
  app.get('/api/v2/budget/suggestions', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    const thisMonth = `${today.slice(0, 7)}-01`;
    const from = addMonths(thisMonth, -3);
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select to_char(e.occurred_on, 'YYYY-MM') as month, coalesce(c.parent_id, e.category_id) as category_id, sum(-e.amount_cents) as cents
          from entries e join accounts a on a.id = e.account_id left join categories c on c.id = e.category_id
          where e.kind = 'normal' and e.amount_cents < 0 and ${SPENDING} and e.category_id is not null
            and e.occurred_on >= ${from}::date and e.occurred_on < ${thisMonth}::date
          group by 1, 2`)
      ).rows as Row[];
      const months = new Set(rows.map((r) => String(r.month))).size;
      const total = new Map<string, number>();
      for (const r of rows) total.set(String(r.category_id), (total.get(String(r.category_id)) ?? 0) + num(r.cents));
      return {
        basisMonths: months,
        items: months ? [...total].map(([categoryId, cents]) => ({ categoryId, avgCents: Math.round(cents / months) })) : [],
        message: months ? `Média dos últimos ${plural(months, 'mês', 'meses')}.` : 'Ainda não há meses fechados com gastos para calcular uma média.',
      };
    });
  });

  // ------------------------------------------------------------------ metas

  const goalView = (g: Row, today: string, monthStart: string) => {
    const target = num(g.target_cents);
    const saved = num(g.balance);
    const remaining = Math.max(0, target - saved);
    const reached = saved >= target;
    const months = g.target_on ? monthsLeft(today, String(g.target_on)) : 0;
    const needed = reached ? 0 : g.target_on ? monthlyNeeded(remaining, months) : null;
    const thisMonth = num(g.this_month);
    const late = !reached && g.target_on !== null && needed === null;
    const status = reached ? 'done' : late ? 'late' : thisMonth >= (needed ?? 0) && (needed ?? 0) > 0 ? 'on_track' : 'open';
    let message: string;
    if (reached) message = 'Meta alcançada! Parabéns.';
    else if (late) message = `O prazo passou e faltam ${brl(remaining)}. Mude a data ou guarde o que falta.`;
    else if (needed === null) message = `Faltam ${brl(remaining)}. Sem prazo definido.`;
    else if (thisMonth >= needed) message = `Você já guardou o combinado deste mês. Faltam ${brl(remaining)} no total.`;
    else message = `Guarde ${brl(needed)} por mês durante ${plural(months, 'mês', 'meses')} para chegar lá.`;
    void monthStart;
    return {
      id: String(g.id),
      name: String(g.name),
      targetCents: target,
      targetOn: g.target_on ? String(g.target_on) : null,
      savedCents: saved,
      remainingCents: remaining,
      percent: target ? Math.min(100, Math.floor((saved / target) * 100)) : 0,
      monthsLeft: months,
      monthlyNeededCents: needed,
      savedThisMonthCents: thisMonth,
      archived: Boolean(g.archived),
      status,
      message,
    };
  };

  app.get('/api/v2/goals', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    const monthStart = `${today.slice(0, 7)}-01`;
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select a.id, a.name, a.target_cents, a.target_on, a.archived_at is not null as archived,
            a.opening_cents + coalesce(sum(e.amount_cents), 0) as balance,
            coalesce(sum(e.amount_cents) filter (where e.amount_cents > 0 and e.occurred_on >= ${monthStart}::date), 0) as this_month
          from accounts a left join entries e on e.account_id = a.id
          where a.kind = 'goal' and a.target_cents is not null
          group by a.id order by a.created_at, a.id`)
      ).rows as Row[];
      const items = rows.map((r) => goalView(r, today, monthStart)).filter((g) => !g.archived);
      const open = items.filter((g) => g.status !== 'done');
      const allNeeded = open.reduce((s, g) => s + (g.monthlyNeededCents ?? 0), 0);
      return {
        items,
        totalMonthlyNeededCents: allNeeded,
        summary: open.length === 0 ? 'Nenhuma meta em andamento.' : `Para cumprir tudo no prazo, guarde ${brl(allNeeded)} por mês.`,
      };
    });
  });

  const moveBody = z.object({ otherAccountId: uuidSchema, amountCents: centsSchema.positive(), occurredOn: dateSchema.optional() });

  /** Guardar na meta: sai de uma conta sua e entra na meta. */
  app.post('/api/v2/goals/:id/save', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const b = moveBody.parse(req.body);
    const on = b.occurredOn ?? todayIn(app.config.TIMEZONE);
    await withUser(req.userId, async (tx) => {
      const [g] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.kind, 'goal')));
      if (!g) throw new HttpError(404, 'goal_not_found');
      if (b.otherAccountId === id) throw new HttpError(400, 'same_account');
      await moveMoney(tx, req.userId, { from: b.otherAccountId, to: id, cents: b.amountCents, on, note: `Guardado em ${g.name}` });
    });
    return reply.code(201).send({ ok: true });
  });

  /** Usar o dinheiro da meta: volta para uma conta sua. Não deixa tirar mais do que tem. */
  app.post('/api/v2/goals/:id/withdraw', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const b = moveBody.parse(req.body);
    const on = b.occurredOn ?? todayIn(app.config.TIMEZONE);
    await withUser(req.userId, async (tx) => {
      const [g] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.kind, 'goal')));
      if (!g) throw new HttpError(404, 'goal_not_found');
      if (b.amountCents > (await balanceOf(tx, id))) throw new HttpError(409, 'not_enough_saved');
      await moveMoney(tx, req.userId, { from: id, to: b.otherAccountId, cents: b.amountCents, on, note: `Retirado de ${g.name}` });
    });
    return reply.code(201).send({ ok: true });
  });

  // ------------------------------------------------------------------ investimentos

  app.get('/api/v2/investments', async (req) =>
    withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select a.id, a.name, a.archived_at is not null as archived,
            a.opening_cents + coalesce(sum(e.amount_cents), 0) as value,
            a.opening_cents + coalesce(sum(e.amount_cents) filter (where e.kind = 'transfer'), 0) as invested,
            max(e.occurred_on) filter (where e.kind = 'yield') as value_on
          from accounts a left join entries e on e.account_id = a.id
          where a.kind = 'investment'
          group by a.id order by a.created_at, a.id`)
      ).rows as Row[];
      const items = rows
        .filter((r) => !r.archived)
        .map((r) => {
          const value = num(r.value);
          const invested = num(r.invested);
          const diff = value - invested;
          return {
            id: String(r.id),
            name: String(r.name),
            valueCents: value,
            investedCents: invested,
            yieldCents: diff,
            valueUpdatedOn: r.value_on ? String(r.value_on) : null,
            message:
              diff === 0 && !r.value_on
                ? 'Informe quanto vale hoje (veja no app do banco) para ver quanto rendeu.'
                : diff >= 0
                  ? `Rendeu ${brl(diff)} até agora.`
                  : `Está ${brl(-diff)} abaixo do que você colocou.`,
          };
        });
      return {
        items,
        totalValueCents: items.reduce((s, i) => s + i.valueCents, 0),
        totalInvestedCents: items.reduce((s, i) => s + i.investedCents, 0),
      };
    }),
  );

  app.post('/api/v2/investments/:id/deposit', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const b = moveBody.parse(req.body);
    const on = b.occurredOn ?? todayIn(app.config.TIMEZONE);
    await withUser(req.userId, async (tx) => {
      const [inv] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.kind, 'investment')));
      if (!inv) throw new HttpError(404, 'investment_not_found');
      if (b.otherAccountId === id) throw new HttpError(400, 'same_account');
      await moveMoney(tx, req.userId, { from: b.otherAccountId, to: id, cents: b.amountCents, on, note: `Aplicado em ${inv.name}` });
    });
    return reply.code(201).send({ ok: true });
  });

  app.post('/api/v2/investments/:id/withdraw', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const b = moveBody.parse(req.body);
    const on = b.occurredOn ?? todayIn(app.config.TIMEZONE);
    await withUser(req.userId, async (tx) => {
      const [inv] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.kind, 'investment')));
      if (!inv) throw new HttpError(404, 'investment_not_found');
      if (b.amountCents > (await balanceOf(tx, id))) throw new HttpError(409, 'not_enough_invested');
      await moveMoney(tx, req.userId, { from: id, to: b.otherAccountId, cents: b.amountCents, on, note: `Resgatado de ${inv.name}` });
    });
    return reply.code(201).send({ ok: true });
  });

  /** "Quanto vale hoje": grava só a diferença como rendimento (ou perda), sem mexer no que foi aplicado. */
  app.post('/api/v2/investments/:id/value', async (req) => {
    const { id } = idParams.parse(req.params);
    const { valueCents } = z.object({ valueCents: z.number().int().min(0).max(1_000_000_000_000) }).parse(req.body);
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const [inv] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.kind, 'investment')));
      if (!inv) throw new HttpError(404, 'investment_not_found');
      const diff = valueCents - (await balanceOf(tx, id));
      if (diff !== 0) {
        await tx.insert(entries).values({ userId: req.userId, accountId: id, occurredOn: today, amountCents: diff, kind: 'yield', description: 'Atualização de valor' });
      }
      return { yieldChangeCents: diff };
    });
  });
}
