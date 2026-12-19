import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { monthBounds, todayIn } from '../lib/dates.js';
import { monthSchema } from '../lib/http.js';

type Row = Record<string, string | number | null>;
const num = (v: string | number | null | undefined) => Number(v ?? 0);

export async function summaryRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  // Resumo do mês: por carteira (entrou, saiu, saldo) e cobranças (a receber, atrasado, recebido).
  app.get('/api/summary', async (req) => {
    const { month } = z.object({ month: monthSchema }).parse(req.query);
    const { from, to } = monthBounds(month);
    const today = todayIn(app.config.TIMEZONE);

    return withUser(req.userId, async (tx) => {
      const walletRows = (
        await tx.execute(sql`
          select w.id, w.kind, w.name,
            coalesce(sum(t.amount_cents) filter (where t.kind = 'income'), 0) as income_all,
            coalesce(sum(t.amount_cents) filter (where t.kind = 'expense'), 0) as expense_all,
            coalesce(sum(t.amount_cents) filter (
              where t.kind = 'income' and t.occurred_on >= ${from}::date and t.occurred_on < ${to}::date), 0) as income_month,
            coalesce(sum(t.amount_cents) filter (
              where t.kind = 'expense' and t.occurred_on >= ${from}::date and t.occurred_on < ${to}::date), 0) as expense_month
          from wallets w
          left join transactions t on t.wallet_id = w.id
          group by w.id
          order by w.kind`)
      ).rows as Row[];

      const chargeRow = ((
        await tx.execute(sql`
          select
            coalesce(sum(amount_cents) filter (
              where status = 'pending' and due_on >= ${today}::date
                and due_on >= ${from}::date and due_on < ${to}::date), 0) as to_receive_cents,
            count(*) filter (
              where status = 'pending' and due_on >= ${today}::date
                and due_on >= ${from}::date and due_on < ${to}::date) as to_receive_count,
            coalesce(sum(amount_cents) filter (where status = 'pending' and due_on < ${today}::date), 0) as overdue_cents,
            count(*) filter (where status = 'pending' and due_on < ${today}::date) as overdue_count,
            coalesce(sum(amount_cents) filter (
              where status = 'paid' and paid_on >= ${from}::date and paid_on < ${to}::date), 0) as received_cents
          from charges`)
      ).rows as Row[])[0];

      return {
        month,
        wallets: walletRows.map((r) => ({
          id: String(r.id),
          kind: String(r.kind),
          name: String(r.name),
          balanceCents: num(r.income_all) - num(r.expense_all),
          incomeMonthCents: num(r.income_month),
          expenseMonthCents: num(r.expense_month),
        })),
        charges: {
          toReceiveCents: num(chargeRow?.to_receive_cents),
          toReceiveCount: num(chargeRow?.to_receive_count),
          overdueCents: num(chargeRow?.overdue_cents),
          overdueCount: num(chargeRow?.overdue_count),
          receivedCents: num(chargeRow?.received_cents),
        },
      };
    });
  });
}
