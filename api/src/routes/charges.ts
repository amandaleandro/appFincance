import { and, asc, eq, gte, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { categories, charges, students, transactions, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { monthBounds, todayIn } from '../lib/dates.js';
import { dateSchema, HttpError, idParams, monthSchema } from '../lib/http.js';

export async function chargeRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  // "Atrasada" não é gravada: é pendente com vencimento antes de hoje (sem job que possa falhar).
  app.get('/api/charges', async (req) => {
    const { month } = z.object({ month: monthSchema }).parse(req.query);
    const { from, to } = monthBounds(month);
    const today = todayIn(app.config.TIMEZONE);
    const rows = await withUser(req.userId, (tx) =>
      tx
        .select({
          id: charges.id,
          studentId: charges.studentId,
          studentName: students.name,
          studentPhone: students.phone,
          dueOn: charges.dueOn,
          amountCents: charges.amountCents,
          status: charges.status,
          paidOn: charges.paidOn,
        })
        .from(charges)
        .innerJoin(students, eq(students.id, charges.studentId))
        .where(and(gte(charges.dueOn, from), lt(charges.dueOn, to)))
        .orderBy(asc(charges.dueOn), asc(students.name)),
    );
    return {
      items: rows.map((r) => ({
        ...r,
        status: r.status === 'pending' && r.dueOn < today ? ('overdue' as const) : r.status,
      })),
    };
  });

  // Gera a cobrança do mês para cada aluno ativo. Idempotente: rodar de novo não duplica.
  app.post('/api/charges/generate', async (req) => {
    const { month } = z.object({ month: monthSchema }).parse(req.body);
    const [year, mon] = month.split('-').map(Number) as [number, number];
    const created = await withUser(req.userId, async (tx) => {
      const res = await tx.execute(sql`
        insert into charges (user_id, student_id, due_on, amount_cents)
        select s.user_id, s.id, make_date(${year}::int, ${mon}::int, s.billing_day::int), s.amount_cents
        from students s
        where s.active and s.amount_cents > 0
        on conflict (student_id, due_on) do nothing
        returning id`);
      return res.rows.length;
    });
    await audit(app.database, { userId: req.userId, action: 'charge.generate', ip: req.ip, meta: { month, created } }, req.log);
    return { created };
  });

  // Marcar como paga cria a receita na carteira Negócio. Idempotente: pagar duas vezes não duplica.
  app.post('/api/charges/:id/pay', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ paidOn: dateSchema.optional() }).parse(req.body ?? {});
    const paidOn = body.paidOn ?? todayIn(app.config.TIMEZONE);

    const result = await withUser(req.userId, async (tx) => {
      const [charge] = await tx.select().from(charges).where(eq(charges.id, id)).for('update');
      if (!charge) throw new HttpError(404, 'not_found');
      if (charge.status === 'canceled') throw new HttpError(409, 'charge_canceled');
      if (charge.status === 'paid') return { charge, alreadyPaid: true };

      const [student] = await tx.select().from(students).where(eq(students.id, charge.studentId)).limit(1);
      const [wallet] = await tx.select().from(wallets).where(eq(wallets.kind, 'business')).limit(1);
      if (!wallet) throw new HttpError(409, 'no_business_wallet');
      const [category] = await tx
        .select()
        .from(categories)
        .where(and(eq(categories.kind, 'income'), eq(categories.name, 'Mensalidades')))
        .limit(1);

      let transactionId: string | null = null;
      if (charge.amountCents > 0) {
        const [trx] = await tx
          .insert(transactions)
          .values({
            userId: req.userId,
            walletId: wallet.id,
            categoryId: category?.id ?? null,
            kind: 'income',
            amountCents: charge.amountCents,
            occurredOn: paidOn,
            description: `Mensalidade: ${student?.name ?? 'aluno'}`,
            source: 'charge',
            externalId: `charge:${charge.id}`,
          })
          .returning({ id: transactions.id });
        transactionId = trx?.id ?? null;
      }
      const [updated] = await tx
        .update(charges)
        .set({ status: 'paid', paidOn, transactionId })
        .where(eq(charges.id, id))
        .returning();
      return { charge: updated ?? charge, alreadyPaid: false };
    });

    if (!result.alreadyPaid) {
      await audit(app.database, { userId: req.userId, action: 'charge.pay', entity: 'charge', entityId: id, ip: req.ip }, req.log);
    }
    return { id: result.charge.id, status: result.charge.status, paidOn: result.charge.paidOn };
  });

  app.post('/api/charges/:id/cancel', async (req) => {
    const { id } = idParams.parse(req.params);
    const row = await withUser(req.userId, async (tx) => {
      const [charge] = await tx.select().from(charges).where(eq(charges.id, id)).for('update');
      if (!charge) throw new HttpError(404, 'not_found');
      if (charge.status === 'paid') throw new HttpError(409, 'charge_paid');
      const [updated] = await tx.update(charges).set({ status: 'canceled' }).where(eq(charges.id, id)).returning();
      return updated ?? charge;
    });
    await audit(app.database, { userId: req.userId, action: 'charge.cancel', entity: 'charge', entityId: id, ip: req.ip }, req.log);
    return { id: row.id, status: row.status };
  });
}
