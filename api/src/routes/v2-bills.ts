import { and, asc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { accounts, billParts, bills, categories, entries } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { addMonths, daysBetween, splitEqual, todayIn } from '../lib/dates.js';
import { dateSchema, HttpError, idParams, MAX_CENTS, uuidSchema } from '../lib/http.js';
import { brl, plural } from '../lib/words.js';

const positiveCents = z.number().int().min(1).max(MAX_CENTS);
const MAX_PARTS = 60;

const schedule = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('equal'), totalCents: positiveCents, count: z.number().int().min(1).max(MAX_PARTS), firstDueOn: dateSchema }),
  z.object({ mode: z.literal('custom'), items: z.array(z.object({ dueOn: dateSchema, amountCents: positiveCents })).min(1).max(MAX_PARTS) }),
]);

type Row = Record<string, string | number | null>;
const num = (v: string | number | null | undefined) => Number(v ?? 0);

/** "vence hoje", "vence em 3 dias", "atrasou 2 dias": é o que a tela mostra ao lado de cada parcela. */
export function dueText(dueOn: string, today: string, direction: 'pay' | 'receive'): string {
  const d = daysBetween(today, dueOn);
  const verb = direction === 'pay' ? 'vence' : 'vence';
  if (d < 0) return `atrasou ${plural(-d, 'dia', 'dias')}`;
  if (d === 0) return `${verb} hoje`;
  if (d === 1) return `${verb} amanhã`;
  return `${verb} em ${d} dias`;
}

export async function closeIfDone(tx: Tx, billId: string) {
  await tx.execute(sql`
    update bills set status = 'done'
    where id = ${billId} and status = 'active'
      and not exists (select 1 from bill_parts where bill_id = ${billId} and status = 'pending')`);
}

export async function v2BillRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  /** Tudo que está em aberto, do mais antigo ao mais novo, já agrupado do jeito que a tela mostra. */
  app.get('/api/v2/bills/open', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select p.id, p.bill_id, b.name, b.direction, p.number, p.due_on, p.amount_cents,
            (select count(*) from bill_parts x where x.bill_id = p.bill_id and x.status <> 'canceled') as total_count
          from bill_parts p join bills b on b.id = p.bill_id
          where p.status = 'pending' and b.status = 'active'
          order by p.due_on, p.number limit 500`)
      ).rows as Row[];
      const items = rows.map((r) => {
        const dueOn = String(r.due_on).slice(0, 10);
        const direction = String(r.direction) as 'pay' | 'receive';
        return {
          id: String(r.id),
          billId: String(r.bill_id),
          name: String(r.name),
          direction,
          number: num(r.number),
          totalCount: num(r.total_count),
          dueOn,
          amountCents: num(r.amount_cents),
          overdue: dueOn < today,
          when: dueText(dueOn, today, direction),
        };
      });
      const sum = (f: (i: (typeof items)[number]) => boolean) => items.filter(f).reduce((s, i) => s + i.amountCents, 0);
      const toPay = sum((i) => i.direction === 'pay');
      const toReceive = sum((i) => i.direction === 'receive');
      const latePay = sum((i) => i.direction === 'pay' && i.overdue);
      const lateReceive = sum((i) => i.direction === 'receive' && i.overdue);
      return {
        items,
        totals: { toPayCents: toPay, toReceiveCents: toReceive, latePayCents: latePay, lateReceiveCents: lateReceive },
        summary:
          items.length === 0
            ? 'Nada a pagar nem a receber por enquanto.'
            : latePay + lateReceive > 0
              ? `Atenção: ${plural(items.filter((i) => i.overdue).length, 'conta atrasada', 'contas atrasadas')}.`
              : `Você tem ${brl(toPay)} a pagar e ${brl(toReceive)} a receber.`,
      };
    });
  });

  app.get('/api/v2/bills', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const rows = (
        await tx.execute(sql`
          select b.id, b.name, b.who, b.direction, b.status,
            count(p.id) filter (where p.status <> 'canceled') as total_count,
            count(p.id) filter (where p.status = 'paid') as paid_count,
            coalesce(sum(p.amount_cents) filter (where p.status <> 'canceled'), 0) as total_cents,
            coalesce(sum(p.amount_cents) filter (where p.status = 'paid'), 0) as paid_cents,
            coalesce(sum(p.amount_cents) filter (where p.status = 'pending'), 0) as pending_cents,
            min(p.due_on) filter (where p.status = 'pending') as next_due_on,
            count(p.id) filter (where p.status = 'pending' and p.due_on < ${today}::date) as late_count
          from bills b left join bill_parts p on p.bill_id = b.id
          group by b.id order by (b.status = 'active') desc, b.created_at desc`)
      ).rows as Row[];
      return {
        items: rows.map((r) => {
          const direction = String(r.direction) as 'pay' | 'receive';
          const paid = num(r.paid_count);
          const total = num(r.total_count);
          const next = r.next_due_on ? String(r.next_due_on).slice(0, 10) : null;
          return {
            id: String(r.id),
            name: String(r.name),
            who: r.who ? String(r.who) : null,
            direction,
            status: String(r.status),
            totalCount: total,
            paidCount: paid,
            totalCents: num(r.total_cents),
            paidCents: num(r.paid_cents),
            pendingCents: num(r.pending_cents),
            nextDueOn: next,
            lateCount: num(r.late_count),
            message:
              r.status === 'canceled'
                ? 'Cancelada.'
                : r.status === 'done'
                  ? 'Tudo certo, nada mais a ' + (direction === 'pay' ? 'pagar.' : 'receber.')
                  : `${paid} de ${total} ${direction === 'pay' ? 'pagas' : 'recebidas'}.${next ? ` Próxima ${dueText(next, today, direction)}.` : ''}`,
          };
        }),
      };
    });
  });

  app.post('/api/v2/bills', async (req, reply) => {
    const b = z
      .object({
        name: z.string().trim().min(1).max(120),
        who: z.string().trim().max(120).nullish(),
        direction: z.enum(['pay', 'receive']),
        notes: z.string().trim().max(500).nullish(),
        categoryId: uuidSchema.nullish(),
        schedule,
      })
      .parse(req.body);
    const plan =
      b.schedule.mode === 'equal'
        ? splitEqual(b.schedule.totalCents, b.schedule.count).map((amountCents, i) => ({ dueOn: addMonths((b.schedule as { firstDueOn: string }).firstDueOn, i), amountCents }))
        : [...b.schedule.items].sort((x, y) => x.dueOn.localeCompare(y.dueOn));
    if (plan.some((p) => p.amountCents < 1)) throw new HttpError(400, 'validation');
    const id = await withUser(req.userId, async (tx) => {
      if (b.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, b.categoryId));
        if (!cat || cat.kind !== (b.direction === 'receive' ? 'income' : 'expense')) throw new HttpError(422, 'invalid_category');
      }
      const [created] = await tx
        .insert(bills)
        .values({ userId: req.userId, name: b.name, who: b.who || null, direction: b.direction, notes: b.notes || null, categoryId: b.categoryId ?? null })
        .returning({ id: bills.id });
      if (!created) throw new HttpError(500, 'internal');
      await tx.insert(billParts).values(plan.map((p, i) => ({ userId: req.userId, billId: created.id, number: i + 1, dueOn: p.dueOn, amountCents: p.amountCents })));
      return created.id;
    });
    await audit(app.database, { userId: req.userId, action: 'bill.create', entity: 'bill', entityId: id, ip: req.ip }, req.log);
    return reply.code(201).send({ id });
  });

  app.get('/api/v2/bills/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const [bill] = await tx.select().from(bills).where(eq(bills.id, id));
      if (!bill) throw new HttpError(404, 'not_found');
      const parts = await tx.select().from(billParts).where(eq(billParts.billId, id)).orderBy(asc(billParts.number));
      return {
        bill: { id: bill.id, name: bill.name, who: bill.who, direction: bill.direction, status: bill.status, notes: bill.notes, categoryId: bill.categoryId },
        parts: parts.map((p) => ({
          id: p.id,
          number: p.number,
          dueOn: p.dueOn,
          amountCents: p.amountCents,
          paidOn: p.paidOn,
          status: p.status === 'pending' && p.dueOn < today ? ('late' as const) : p.status,
          when: p.status === 'pending' ? dueText(p.dueOn, today, bill.direction) : null,
        })),
      };
    });
  });

  app.patch('/api/v2/bills/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        who: z.string().trim().max(120).nullable().optional(),
        notes: z.string().trim().max(500).nullable().optional(),
        categoryId: uuidSchema.nullable().optional(),
        status: z.literal('canceled').optional(),
      })
      .refine((v) => Object.keys(v).length > 0)
      .parse(req.body);
    await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select().from(bills).where(eq(bills.id, id)).for('update');
      if (!cur) throw new HttpError(404, 'not_found');
      if (cur.status === 'canceled') throw new HttpError(409, 'bill_canceled');
      if (b.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, b.categoryId));
        if (!cat || cat.kind !== (cur.direction === 'receive' ? 'income' : 'expense')) throw new HttpError(422, 'invalid_category');
      }
      await tx.update(bills).set(b).where(eq(bills.id, id));
      // Cancelar cancela só o que falta; o que já foi pago continua no histórico.
      if (b.status === 'canceled') await tx.update(billParts).set({ status: 'canceled' }).where(and(eq(billParts.billId, id), eq(billParts.status, 'pending')));
    });
    return { ok: true };
  });

  /** Corrigir valor e/ou data de uma parcela que ainda não foi paga. "Repetir nas próximas" serve para reajuste (o aluguel subiu). */
  app.patch('/api/v2/bill-parts/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = z
      .object({ amountCents: positiveCents.optional(), dueOn: dateSchema.optional(), repeatOnNext: z.boolean().optional() })
      .refine((v) => v.amountCents !== undefined || v.dueOn !== undefined)
      .parse(req.body);
    return withUser(req.userId, async (tx) => {
      const [p] = await tx.select().from(billParts).where(eq(billParts.id, id)).for('update');
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status !== 'pending') throw new HttpError(409, 'part_not_pending');
      await tx.update(billParts).set({ ...(b.amountCents !== undefined && { amountCents: b.amountCents }), ...(b.dueOn !== undefined && { dueOn: b.dueOn }) }).where(eq(billParts.id, id));
      let changedNext = 0;
      if (b.repeatOnNext && b.amountCents !== undefined) {
        const r = await tx
          .update(billParts)
          .set({ amountCents: b.amountCents })
          .where(and(eq(billParts.billId, p.billId), eq(billParts.status, 'pending'), sql`${billParts.number} > ${p.number}`))
          .returning({ id: billParts.id });
        changedNext = r.length;
      }
      return { changedNext };
    });
  });

  /**
   * Pagar (ou receber) uma parcela cria a movimentação na conta escolhida.
   * Sem conta escolhida, usa a única conta corrente; havendo mais de uma, pede para escolher.
   * Pagar de novo não duplica.
   */
  app.post('/api/v2/bill-parts/:id/pay', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = z.object({ accountId: uuidSchema.optional(), paidOn: dateSchema.optional() }).parse(req.body ?? {});
    const paidOn = b.paidOn ?? todayIn(app.config.TIMEZONE);
    const out = await withUser(req.userId, async (tx) => {
      const [p] = await tx.select().from(billParts).where(eq(billParts.id, id)).for('update');
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status === 'canceled') throw new HttpError(409, 'part_canceled');
      if (p.status === 'paid') return { already: true };
      const [bill] = await tx.select().from(bills).where(eq(bills.id, p.billId));
      if (!bill) throw new HttpError(404, 'not_found');
      let accountId = b.accountId;
      if (!accountId) {
        const cands = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.kind, 'checking'), sql`${accounts.archivedAt} is null`));
        if (cands.length !== 1) throw new HttpError(409, 'choose_account');
        accountId = cands[0]!.id;
      }
      const [acc] = await tx.select().from(accounts).where(eq(accounts.id, accountId));
      if (!acc || ['goal', 'investment'].includes(acc.kind)) throw new HttpError(404, 'account_not_found');
      const [total] = (await tx.execute(sql`select count(*)::int as n from bill_parts where bill_id = ${p.billId} and status <> 'canceled'`)).rows as { n: number }[];
      const [entry] = await tx
        .insert(entries)
        .values({
          userId: req.userId,
          accountId,
          occurredOn: paidOn,
          amountCents: bill.direction === 'receive' ? p.amountCents : -p.amountCents,
          categoryId: bill.categoryId,
          description: `${bill.name} (${p.number}/${total?.n ?? p.number})`.slice(0, 200),
          externalId: `bill-part:${p.id}`,
        })
        .returning({ id: entries.id });
      await tx.update(billParts).set({ status: 'paid', paidOn, entryId: entry?.id ?? null }).where(eq(billParts.id, id));
      await closeIfDone(tx, p.billId);
      return { already: false };
    });
    if (!out.already) await audit(app.database, { userId: req.userId, action: 'bill_part.pay', entity: 'bill_part', entityId: id, ip: req.ip }, req.log);
    return { ok: true, status: 'paid' };
  });

  /** Desfazer pagamento: apaga a movimentação e a parcela volta a ficar em aberto. */
  app.post('/api/v2/bill-parts/:id/undo', async (req) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [p] = await tx.select().from(billParts).where(eq(billParts.id, id)).for('update');
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status !== 'paid') throw new HttpError(409, 'part_not_paid');
      if (p.entryId) await tx.delete(entries).where(eq(entries.id, p.entryId));
      await tx.update(billParts).set({ status: 'pending', paidOn: null, entryId: null }).where(eq(billParts.id, id));
      await tx.update(bills).set({ status: 'active' }).where(and(eq(bills.id, p.billId), eq(bills.status, 'done')));
    });
    return { ok: true, status: 'pending' };
  });

  app.post('/api/v2/bill-parts/:id/cancel', async (req) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [p] = await tx.select().from(billParts).where(eq(billParts.id, id)).for('update');
      if (!p) throw new HttpError(404, 'not_found');
      if (p.status === 'paid') throw new HttpError(409, 'part_paid');
      await tx.update(billParts).set({ status: 'canceled' }).where(eq(billParts.id, id));
      await closeIfDone(tx, p.billId);
    });
    return { ok: true, status: 'canceled' };
  });
}
