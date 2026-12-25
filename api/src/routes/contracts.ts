import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { categories, contracts, installments, transactions, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { addMonths, splitEqual, todayIn } from '../lib/dates.js';
import { dateSchema, HttpError, idParams, MAX_CENTS, omitUser, uuidSchema } from '../lib/http.js';

const positiveCents = z.number().int().min(1).max(MAX_CENTS);
const MAX_INSTALLMENTS = 60;

const scheduleSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('equal'),
    totalCents: positiveCents,
    count: z.number().int().min(1).max(MAX_INSTALLMENTS),
    firstDueOn: dateSchema,
  }),
  z.object({
    mode: z.literal('custom'),
    items: z.array(z.object({ dueOn: dateSchema, amountCents: positiveCents })).min(1).max(MAX_INSTALLMENTS),
  }),
]);

const createBody = z.object({
  name: z.string().trim().min(1).max(120),
  counterparty: z.string().trim().max(120).nullish(),
  direction: z.enum(['receivable', 'payable']),
  notes: z.string().trim().max(500).nullish(),
  categoryId: uuidSchema.nullish(),
  schedule: scheduleSchema,
});

const patchBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    counterparty: z.string().trim().max(120).nullable().optional(),
    notes: z.string().trim().max(500).nullable().optional(),
    status: z.enum(['active', 'closed', 'canceled']).optional(),
    categoryId: uuidSchema.nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nada para alterar');

type Row = Record<string, string | number | null>;
const num = (v: string | number | null | undefined) => Number(v ?? 0);

export async function contractRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  // Todas as parcelas em aberto (contratos ativos), da mais antiga para a mais nova.
  // "Atrasada" é calculada: pendente com vencimento antes de hoje.
  app.get('/api/installments', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select i.id, i.contract_id, c.name, c.direction, c.category_id, i.number, i.due_on, i.amount_cents,
            (select count(*) from installments x where x.contract_id = i.contract_id and x.status <> 'canceled') as total_count
          from installments i
          join contracts c on c.id = i.contract_id
          where i.status = 'pending' and c.status = 'active'
          order by i.due_on asc, i.number asc
          limit 500`)
      ).rows as Row[];
      const items = rows.map((r) => {
        const dueOn = String(r.due_on).slice(0, 10);
        return {
          id: String(r.id),
          contractId: String(r.contract_id),
          name: String(r.name),
          direction: String(r.direction),
          categoryId: r.category_id === null || r.category_id === undefined ? null : String(r.category_id),
          number: num(r.number),
          totalCount: num(r.total_count),
          dueOn,
          amountCents: num(r.amount_cents),
          overdue: dueOn < today,
        };
      });
      const sum = (direction: string, overdueOnly = false) =>
        items.filter((i) => i.direction === direction && (!overdueOnly || i.overdue)).reduce((a, i) => a + i.amountCents, 0);
      return {
        items,
        totals: {
          receivableCents: sum('receivable'),
          payableCents: sum('payable'),
          overdueCount: items.filter((i) => i.overdue).length,
          overdueReceivableCents: sum('receivable', true),
          overduePayableCents: sum('payable', true),
        },
      };
    });
  });

  // Lista com totais por contrato e a projeção dos próximos meses (só parcelas pendentes).
  app.get('/api/contracts', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select c.id, c.name, c.counterparty, c.direction, c.status,
            count(i.id) filter (where i.status <> 'canceled') as total_count,
            count(i.id) filter (where i.status = 'paid') as paid_count,
            coalesce(sum(i.amount_cents) filter (where i.status <> 'canceled'), 0) as total_cents,
            coalesce(sum(i.amount_cents) filter (where i.status = 'paid'), 0) as paid_cents,
            coalesce(sum(i.amount_cents) filter (where i.status = 'pending'), 0) as pending_cents,
            min(i.due_on) filter (where i.status = 'pending') as next_due_on,
            count(i.id) filter (where i.status = 'pending' and i.due_on < ${today}::date) as overdue_count
          from contracts c
          left join installments i on i.contract_id = c.id
          group by c.id
          order by (c.status = 'active') desc, c.created_at desc`)
      ).rows as Row[];

      const monthStart = `${today.slice(0, 7)}-01`;
      const proj = (
        await tx.execute(sql`
          select to_char(i.due_on, 'YYYY-MM') as month, c.direction, sum(i.amount_cents) as cents
          from installments i join contracts c on c.id = i.contract_id
          where i.status = 'pending' and i.due_on >= ${monthStart}::date
          group by 1, 2`)
      ).rows as Row[];
      const overdue = (
        await tx.execute(sql`
          select c.direction, sum(i.amount_cents) as cents
          from installments i join contracts c on c.id = i.contract_id
          where i.status = 'pending' and i.due_on < ${today}::date
          group by 1`)
      ).rows as Row[];

      const projection = Array.from({ length: 6 }, (_, k) => {
        const month = addMonths(monthStart, k).slice(0, 7);
        const sumFor = (direction: string) =>
          proj.filter((p) => p.month === month && p.direction === direction).reduce((a, p) => a + num(p.cents), 0);
        return { month, inCents: sumFor('receivable'), outCents: sumFor('payable') };
      });
      const overdueFor = (direction: string) =>
        overdue.filter((o) => o.direction === direction).reduce((a, o) => a + num(o.cents), 0);

      return {
        items: rows.map((r) => ({
          id: String(r.id),
          name: String(r.name),
          counterparty: r.counterparty === null ? null : String(r.counterparty),
          direction: String(r.direction),
          status: String(r.status),
          totalCount: num(r.total_count),
          paidCount: num(r.paid_count),
          totalCents: num(r.total_cents),
          paidCents: num(r.paid_cents),
          pendingCents: num(r.pending_cents),
          nextDueOn: r.next_due_on === null ? null : String(r.next_due_on).slice(0, 10),
          overdueCount: num(r.overdue_count),
        })),
        projection,
        overdue: { inCents: overdueFor('receivable'), outCents: overdueFor('payable') },
      };
    });
  });

  app.post('/api/contracts', async (req, reply) => {
    const body = createBody.parse(req.body);
    const plan =
      body.schedule.mode === 'equal'
        ? splitEqual(body.schedule.totalCents, body.schedule.count).map((amountCents, i) => ({
            dueOn: addMonths((body.schedule as { firstDueOn: string }).firstDueOn, i),
            amountCents,
          }))
        : [...body.schedule.items].sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    // Com poucos centavos e muitas parcelas, a divisão daria parcela zero: o banco recusaria.
    if (plan.some((p) => p.amountCents < 1)) throw new HttpError(400, 'validation');

    const contractId = await withUser(req.userId, async (tx) => {
      if (body.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, body.categoryId)).limit(1);
        if (!cat || cat.kind !== (body.direction === 'receivable' ? 'income' : 'expense')) throw new HttpError(422, 'invalid_category');
      }
      const [created] = await tx
        .insert(contracts)
        .values({
          userId: req.userId,
          name: body.name,
          counterparty: body.counterparty || null,
          direction: body.direction,
          notes: body.notes || null,
          categoryId: body.categoryId ?? null,
        })
        .returning({ id: contracts.id });
      if (!created) throw new HttpError(500, 'internal');
      await tx.insert(installments).values(
        plan.map((p, i) => ({
          userId: req.userId,
          contractId: created.id,
          number: i + 1,
          dueOn: p.dueOn,
          amountCents: p.amountCents,
        })),
      );
      return created.id;
    });
    await audit(
      app.database,
      { userId: req.actorId, ownerId: req.userId, action: 'contract.create', entity: 'contract', entityId: contractId, ip: req.ip },
      req.log,
    );
    return reply.code(201).send({ id: contractId });
  });

  app.get('/api/contracts/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const [contract] = await tx.select().from(contracts).where(eq(contracts.id, id)).limit(1);
      if (!contract) throw new HttpError(404, 'not_found');
      const rows = await tx
        .select()
        .from(installments)
        .where(eq(installments.contractId, id))
        .orderBy(asc(installments.number));
      return {
        contract: omitUser(contract),
        installments: rows.map((r) => ({
          id: r.id,
          number: r.number,
          dueOn: r.dueOn,
          amountCents: r.amountCents,
          paidOn: r.paidOn,
          // "Atrasada" é derivada, como nas cobranças.
          status: r.status === 'pending' && r.dueOn < today ? ('overdue' as const) : r.status,
        })),
      };
    });
  });

  app.patch('/api/contracts/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = patchBody.parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [current] = await tx.select().from(contracts).where(eq(contracts.id, id)).for('update');
      if (!current) throw new HttpError(404, 'not_found');
      if (current.status === 'canceled') throw new HttpError(409, 'contract_canceled');
      if (body.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, body.categoryId)).limit(1);
        if (!cat || cat.kind !== (current.direction === 'receivable' ? 'income' : 'expense')) throw new HttpError(422, 'invalid_category');
      }
      const [updated] = await tx.update(contracts).set(body).where(eq(contracts.id, id)).returning();
      // Cancelar o contrato cancela o que ainda não foi pago; o que já foi pago continua no histórico.
      if (body.status === 'canceled') {
        await tx
          .update(installments)
          .set({ status: 'canceled' })
          .where(and(eq(installments.contractId, id), eq(installments.status, 'pending')));
      }
      return updated ?? current;
    });
    await audit(
      app.database,
      { userId: req.actorId, ownerId: req.userId, action: 'contract.update', entity: 'contract', entityId: id, ip: req.ip },
      req.log,
    );
    return omitUser(row);
  });

  // Corrigir valor e/ou vencimento de uma parcela que ainda não foi paga.
  // "applyToFollowing" repete o novo valor nas próximas parcelas pendentes (ex.: o aluguel subiu).
  app.patch('/api/installments/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({ amountCents: positiveCents.optional(), dueOn: dateSchema.optional(), applyToFollowing: z.boolean().optional() })
      .refine((b) => b.amountCents !== undefined || b.dueOn !== undefined, 'nada para alterar')
      .parse(req.body);
    const changed = await withUser(req.userId, async (tx) => {
      const [inst] = await tx.select().from(installments).where(eq(installments.id, id)).for('update');
      if (!inst) throw new HttpError(404, 'not_found');
      if (inst.status !== 'pending') throw new HttpError(409, 'installment_not_pending');
      await tx
        .update(installments)
        .set({ ...(body.amountCents !== undefined && { amountCents: body.amountCents }), ...(body.dueOn !== undefined && { dueOn: body.dueOn }) })
        .where(eq(installments.id, id));
      let following = 0;
      if (body.applyToFollowing && body.amountCents !== undefined) {
        const rows = await tx
          .update(installments)
          .set({ amountCents: body.amountCents })
          .where(
            and(eq(installments.contractId, inst.contractId), eq(installments.status, 'pending'), sql`${installments.number} > ${inst.number}`),
          )
          .returning({ id: installments.id });
        following = rows.length;
      }
      return following;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'installment.update', entity: 'installment', entityId: id, ip: req.ip }, req.log);
    return { id, updatedFollowing: changed };
  });

  // Pagar uma parcela cria o lançamento (receita ou despesa). Idempotente: pagar de novo não duplica.
  app.post('/api/installments/:id/pay', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ paidOn: dateSchema.optional(), walletId: uuidSchema.optional() }).parse(req.body ?? {});
    const paidOn = body.paidOn ?? todayIn(app.config.TIMEZONE);

    const result = await withUser(req.userId, async (tx) => {
      const [inst] = await tx.select().from(installments).where(eq(installments.id, id)).for('update');
      if (!inst) throw new HttpError(404, 'not_found');
      if (inst.status === 'canceled') throw new HttpError(409, 'installment_canceled');
      if (inst.status === 'paid') return { inst, alreadyPaid: true };

      const [contract] = await tx.select().from(contracts).where(eq(contracts.id, inst.contractId)).limit(1);
      if (!contract) throw new HttpError(404, 'not_found');
      const [wallet] = body.walletId
        ? await tx.select().from(wallets).where(eq(wallets.id, body.walletId)).limit(1)
        : await tx.select().from(wallets).where(eq(wallets.kind, 'business')).limit(1);
      if (!wallet) throw new HttpError(body.walletId ? 404 : 409, body.walletId ? 'not_found' : 'no_business_wallet');

      const [total] = (
        await tx.execute(sql`select count(*)::int as n from installments where contract_id = ${inst.contractId} and status <> 'canceled'`)
      ).rows as { n: number }[];
      const [trx] = await tx
        .insert(transactions)
        .values({
          userId: req.userId,
          walletId: wallet.id,
          categoryId: contract.categoryId,
          kind: contract.direction === 'receivable' ? 'income' : 'expense',
          amountCents: inst.amountCents,
          occurredOn: paidOn,
          description: `${contract.name} (${inst.number}/${total?.n ?? inst.number})`.slice(0, 200),
          source: 'installment',
          externalId: `installment:${inst.id}`,
        })
        .returning({ id: transactions.id });
      const [updated] = await tx
        .update(installments)
        .set({ status: 'paid', paidOn, transactionId: trx?.id ?? null })
        .where(eq(installments.id, id))
        .returning();
      await closeIfDone(tx, inst.contractId);
      return { inst: updated ?? inst, alreadyPaid: false };
    });

    if (!result.alreadyPaid) {
      await audit(
        app.database,
        { userId: req.actorId, ownerId: req.userId, action: 'installment.pay', entity: 'installment', entityId: id, ip: req.ip },
        req.log,
      );
    }
    return { id: result.inst.id, status: result.inst.status, paidOn: result.inst.paidOn };
  });

  app.post('/api/installments/:id/cancel', async (req) => {
    const { id } = idParams.parse(req.params);
    const row = await withUser(req.userId, async (tx) => {
      const [inst] = await tx.select().from(installments).where(eq(installments.id, id)).for('update');
      if (!inst) throw new HttpError(404, 'not_found');
      if (inst.status === 'paid') throw new HttpError(409, 'installment_paid');
      const [updated] = await tx.update(installments).set({ status: 'canceled' }).where(eq(installments.id, id)).returning();
      await closeIfDone(tx, inst.contractId);
      return updated ?? inst;
    });
    await audit(
      app.database,
      { userId: req.actorId, ownerId: req.userId, action: 'installment.cancel', entity: 'installment', entityId: id, ip: req.ip },
      req.log,
    );
    return { id: row.id, status: row.status };
  });
}

/** Contrato ativo sem nenhuma parcela pendente passa a "encerrado". */
export async function closeIfDone(
  tx: { execute: (q: ReturnType<typeof sql>) => Promise<{ rows: unknown[] }> },
  contractId: string,
) {
  await tx.execute(sql`
    update contracts set status = 'closed'
    where id = ${contractId} and status = 'active'
      and not exists (select 1 from installments where contract_id = ${contractId} and status = 'pending')`);
}
