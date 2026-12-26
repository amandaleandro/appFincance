import { and, desc, type SQL, eq, gte, ilike, lt, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { accounts, entries } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { todayIn } from '../lib/dates.js';
import { centsSchema, dateSchema, HttpError, idParams, monthSchema, uuidSchema } from '../lib/http.js';

const MAX_ACCOUNTS = 30;
const nameSchema = z.string().trim().min(1).max(40);
const descSchema = z.string().trim().max(200).default('');

/** Contas que entram no "dinheiro que você tem agora". Cartão, vale, meta e investimento ficam de fora. */
const COUNTS_IN_TOTAL = ['checking', 'cash'];

export async function v2Routes(app: FastifyInstance) {
  const { withUser } = app.database;

  // ------------------------------------------------------------------ contas

  const accountBody = z.object({
    name: nameSchema,
    kind: z.enum(['checking', 'cash', 'card', 'benefit', 'investment', 'goal']),
    openingCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).default(0),
    cardClosingDay: z.number().int().min(1).max(31).optional(),
    cardDueDay: z.number().int().min(1).max(31).optional(),
    targetCents: centsSchema.positive().optional(),
    targetOn: dateSchema.optional(),
  });

  /** Contas com saldo = saldo inicial + soma das movimentações. */
  app.get('/api/v2/accounts', async (req) =>
    withUser(req.userId, async (tx) => {
      const rows = await tx
        .select({
          id: accounts.id,
          name: accounts.name,
          kind: accounts.kind,
          openingCents: accounts.openingCents,
          cardClosingDay: accounts.cardClosingDay,
          cardDueDay: accounts.cardDueDay,
          targetCents: accounts.targetCents,
          targetOn: accounts.targetOn,
          archived: sql<boolean>`${accounts.archivedAt} is not null`,
          balanceCents: sql<string>`accounts.opening_cents + coalesce((select sum(e.amount_cents) from entries e where e.account_id = accounts.id), 0)`,
        })
        .from(accounts)
        .orderBy(accounts.createdAt, accounts.id);
      return {
        items: rows.map((r) => ({ ...r, balanceCents: Number(r.balanceCents), countsInTotal: COUNTS_IN_TOTAL.includes(r.kind) })),
      };
    }),
  );

  app.post('/api/v2/accounts', async (req, reply) => {
    const b = accountBody.parse(req.body);
    if (b.kind === 'card' && (!b.cardClosingDay || !b.cardDueDay)) throw new HttpError(400, 'card_needs_days');
    if (b.kind !== 'goal' && (b.targetCents || b.targetOn)) throw new HttpError(400, 'target_only_for_goal');
    const row = await withUser(req.userId, async (tx) => {
      const [{ n } = { n: 0 }] = await tx.select({ n: sql<number>`count(*)::int` }).from(accounts);
      if (n >= MAX_ACCOUNTS) throw new HttpError(409, 'too_many_accounts');
      const [created] = await tx
        .insert(accounts)
        .values({
          userId: req.userId,
          name: b.name,
          kind: b.kind,
          openingCents: b.openingCents,
          cardClosingDay: b.kind === 'card' ? b.cardClosingDay : null,
          cardDueDay: b.kind === 'card' ? b.cardDueDay : null,
          targetCents: b.targetCents ?? null,
          targetOn: b.targetOn ?? null,
        })
        .returning();
      return created;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'account.create', entity: 'account', entityId: row?.id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: row?.id });
  });

  app.patch('/api/v2/accounts/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = z
      .object({ name: nameSchema.optional(), targetCents: centsSchema.positive().nullable().optional(), targetOn: dateSchema.nullable().optional(), archived: z.boolean().optional() })
      .refine((v) => Object.keys(v).length > 0)
      .parse(req.body);
    const result = await withUser(req.userId, async (tx) => {
      const [acc] = await tx.select().from(accounts).where(eq(accounts.id, id));
      if (!acc) throw new HttpError(404, 'not_found');
      if (acc.kind !== 'goal' && (b.targetCents !== undefined || b.targetOn !== undefined)) throw new HttpError(400, 'target_only_for_goal');
      await tx
        .update(accounts)
        .set({
          ...(b.name !== undefined && { name: b.name }),
          ...(b.targetCents !== undefined && { targetCents: b.targetCents }),
          ...(b.targetOn !== undefined && { targetOn: b.targetOn }),
          ...(b.archived !== undefined && { archivedAt: b.archived ? new Date() : null }),
        })
        .where(eq(accounts.id, id));
      return { ok: true };
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'account.update', entity: 'account', entityId: id, ip: req.ip }, req.log);
    return result;
  });

  /** Só apaga conta sem movimentações; senão o histórico some. O front oferece "arquivar". */
  app.delete('/api/v2/accounts/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const result = await withUser(req.userId, async (tx) => {
      const [used] = await tx.select({ n: sql<number>`count(*)::int` }).from(entries).where(eq(entries.accountId, id));
      if ((used?.n ?? 0) > 0) throw new HttpError(409, 'account_has_entries');
      const gone = await tx.delete(accounts).where(eq(accounts.id, id)).returning({ id: accounts.id });
      if (gone.length === 0) throw new HttpError(404, 'not_found');
      return { ok: true };
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'account.delete', entity: 'account', entityId: id, ip: req.ip }, req.log);
    return result;
  });

  /** "Acertar saldo": cria uma movimentação com a diferença, em vez de reescrever o histórico. */
  app.post('/api/v2/accounts/:id/adjust', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = z.object({ balanceCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000) }).parse(req.body);
    const today = todayIn(app.config.TIMEZONE);
    const result = await withUser(req.userId, async (tx) => {
      await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, id)).for('update');
      const [acc] = await tx
        .select({ id: accounts.id, opening: accounts.openingCents, sum: sql<string>`coalesce((select sum(e.amount_cents) from entries e where e.account_id = accounts.id), 0)` })
        .from(accounts)
        .where(eq(accounts.id, id));
      if (!acc) throw new HttpError(404, 'not_found');
      const diff = b.balanceCents - (acc.opening + Number(acc.sum));
      if (diff !== 0) {
        await tx.insert(entries).values({ userId: req.userId, accountId: id, occurredOn: today, amountCents: diff, description: 'Acerto de saldo' });
      }
      return { adjustedCents: diff };
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'account.adjust', entity: 'account', entityId: id, ip: req.ip }, req.log);
    return result;
  });

  // ------------------------------------------------------------------ lançamentos

  const entryBody = z.object({
    accountId: uuidSchema,
    occurredOn: dateSchema,
    /** Positivo entra, negativo sai. */
    amountCents: z.number().int().refine((n) => n !== 0 && Math.abs(n) <= 1_000_000_000, 'valor inválido'),
    categoryId: uuidSchema.nullable().optional(),
    description: descSchema,
  });

  app.get('/api/v2/entries', async (req) => {
    const q = z
      .object({ month: monthSchema.optional(), accountId: uuidSchema.optional(), q: z.string().trim().min(2).max(60).optional() })
      .parse(req.query);
    const where: SQL[] = [];
    if (q.month) {
      const start = `${q.month}-01`;
      const [y, m] = q.month.split('-').map(Number) as [number, number];
      const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      where.push(gte(entries.occurredOn, start), lt(entries.occurredOn, next));
    }
    if (q.accountId) where.push(eq(entries.accountId, q.accountId));
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, '\\$&')}%`;
      where.push(or(ilike(entries.description, like))!);
    }
    return withUser(req.userId, async (tx) => ({
      items: await tx
        .select({
          id: entries.id,
          accountId: entries.accountId,
          occurredOn: entries.occurredOn,
          amountCents: entries.amountCents,
          kind: entries.kind,
          categoryId: entries.categoryId,
          description: entries.description,
          transferId: entries.transferId,
        })
        .from(entries)
        .where(and(...where))
        .orderBy(desc(entries.occurredOn), desc(entries.createdAt))
        .limit(q.month ? 1000 : 100),
    }));
  });

  app.post('/api/v2/entries', async (req, reply) => {
    const b = entryBody.parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [acc] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, b.accountId));
      if (!acc) throw new HttpError(404, 'account_not_found');
      const [created] = await tx
        .insert(entries)
        .values({ userId: req.userId, accountId: b.accountId, occurredOn: b.occurredOn, amountCents: b.amountCents, categoryId: b.categoryId ?? null, description: b.description })
        .returning({ id: entries.id });
      return created;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'entry.create', entity: 'entry', entityId: row?.id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: row?.id });
  });

  app.patch('/api/v2/entries/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const b = entryBody.partial().parse(req.body);
    const result = await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select().from(entries).where(eq(entries.id, id));
      if (!cur) throw new HttpError(404, 'not_found');
      if (cur.kind !== 'normal') throw new HttpError(409, 'edit_transfer_instead');
      await tx
        .update(entries)
        .set({
          ...(b.accountId !== undefined && { accountId: b.accountId }),
          ...(b.occurredOn !== undefined && { occurredOn: b.occurredOn }),
          ...(b.amountCents !== undefined && { amountCents: b.amountCents }),
          ...(b.categoryId !== undefined && { categoryId: b.categoryId }),
          ...(b.description !== undefined && { description: b.description }),
        })
        .where(eq(entries.id, id));
      return { ok: true };
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'entry.update', entity: 'entry', entityId: id, ip: req.ip }, req.log);
    return result;
  });

  /** Apagar uma perna de transferência apaga as duas. */
  app.delete('/api/v2/entries/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const transferId = await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select().from(entries).where(eq(entries.id, id));
      if (!cur) throw new HttpError(404, 'not_found');
      if (cur.transferId) await tx.delete(entries).where(eq(entries.transferId, cur.transferId));
      else await tx.delete(entries).where(eq(entries.id, id));
      return cur.transferId;
    });
    const what = transferId ? { action: 'transfer.delete', entity: 'transfer', entityId: transferId } : { action: 'entry.delete', entity: 'entry', entityId: id };
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, ...what, ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  // ------------------------------------------------------------------ transferências

  /** Duas linhas com o mesmo transfer_id, na mesma transação: sai de uma conta e entra na outra. */
  app.post('/api/v2/transfers', async (req, reply) => {
    const b = z
      .object({ fromAccountId: uuidSchema, toAccountId: uuidSchema, amountCents: centsSchema.positive(), occurredOn: dateSchema, description: descSchema })
      .refine((v) => v.fromAccountId !== v.toAccountId, 'contas iguais')
      .parse(req.body);
    const transferId = crypto.randomUUID();
    await withUser(req.userId, async (tx) => {
      const found = await tx.select({ id: accounts.id }).from(accounts).where(or(eq(accounts.id, b.fromAccountId), eq(accounts.id, b.toAccountId)));
      if (found.length !== 2) throw new HttpError(404, 'account_not_found');
      await tx.insert(entries).values([
        { userId: req.userId, accountId: b.fromAccountId, occurredOn: b.occurredOn, amountCents: -b.amountCents, kind: 'transfer', transferId, description: b.description },
        { userId: req.userId, accountId: b.toAccountId, occurredOn: b.occurredOn, amountCents: b.amountCents, kind: 'transfer', transferId, description: b.description },
      ]);
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'transfer.create', entity: 'transfer', entityId: transferId, ip: req.ip }, req.log);
    return reply.code(201).send({ transferId });
  });

  // ------------------------------------------------------------------ painel

  /** Tudo que o Painel mostra, numa chamada: saldo, resumo do mês e quanto entrou/saiu (transferências não contam). */
  app.get('/api/v2/dashboard', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    const monthStart = `${today.slice(0, 7)}-01`;
    return withUser(req.userId, async (tx) => {
      const [bal] = await tx
        .select({
          total: sql<string>`coalesce(sum(accounts.opening_cents + coalesce((select sum(e.amount_cents) from entries e where e.account_id = accounts.id), 0)), 0)`,
        })
        .from(accounts)
        .where(and(sql`${accounts.kind} in ('checking', 'cash')`, sql`${accounts.archivedAt} is null`));
      const [m] = await tx
        .select({
          income: sql<string>`coalesce(sum(case when ${entries.amountCents} > 0 then ${entries.amountCents} else 0 end), 0)`,
          expense: sql<string>`coalesce(sum(case when ${entries.amountCents} < 0 then -${entries.amountCents} else 0 end), 0)`,
        })
        .from(entries)
        .where(and(eq(entries.kind, 'normal'), gte(entries.occurredOn, monthStart)));
      return {
        today,
        totalCents: Number(bal?.total ?? 0),
        month: { incomeCents: Number(m?.income ?? 0), expenseCents: Number(m?.expense ?? 0) },
      };
    });
  });
}
