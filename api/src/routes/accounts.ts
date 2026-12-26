import { and, asc, count, desc, eq, gt, gte, lte, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lockData } from '../db/client.js';
import { transactions, transfers, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { accountBalances, defaultWalletId, setBalance } from '../lib/balance.js';
import { cardCycle } from '../lib/card.js';
import { todayIn } from '../lib/dates.js';
import { dateSchema, HttpError, uuidSchema } from '../lib/http.js';

const LIMIT = 1_000_000_000;
const MAX_ACCOUNTS = 12;
const nameSchema = z.string().trim().min(1).max(40);

export async function walletAccountRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  /** Contas com saldo. A carteira "Negócio" que veio de fábrica só aparece se alguém a usou. */
  app.get('/api/accounts', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => {
      const rows = await tx.select().from(wallets).orderBy(asc(wallets.createdAt), asc(wallets.id));
      const balances = await accountBalances(tx, today);
      const def = await defaultWalletId(tx);
      const used = new Set<string>();
      for (const t of await tx.selectDistinct({ id: transactions.walletId }).from(transactions)) used.add(t.id);
      for (const t of await tx.select({ a: transfers.fromWalletId, b: transfers.toWalletId }).from(transfers)) {
        used.add(t.a);
        used.add(t.b);
      }
      const all = [];
      for (const w of rows.filter((w) => w.kind === 'personal' || used.has(w.id) || w.openingCents !== 0)) {
        const balanceCents = balances.get(w.id) ?? 0;
        let card = null;
        if (w.cardClosingDay !== null && w.cardDueDay !== null) {
          const cy = cardCycle(today, w.cardClosingDay, w.cardDueDay);
          const [o] = await tx
            .select({ n: sql<string>`coalesce(sum(case when ${transactions.kind} = 'expense' then ${transactions.amountCents} else -${transactions.amountCents} end), 0)` })
            .from(transactions)
            .where(and(eq(transactions.walletId, w.id), gt(transactions.occurredOn, cy.lastClosing), lte(transactions.occurredOn, cy.nextClosing)));
          const openCents = Math.max(0, Number(o?.n ?? 0));
          const owedCents = Math.max(0, -balanceCents);
          card = {
            closingDay: w.cardClosingDay,
            dueDay: w.cardDueDay,
            openCents,
            closedCents: Math.max(0, owedCents - openCents),
            owedCents,
            closesOn: cy.nextClosing,
            closedDueOn: cy.closedDue,
            openDueOn: cy.openDue,
          };
        }
        let benefit = null;
        if (w.isBenefit) {
          const monthStart = `${today.slice(0, 7)}-01`;
          const [m] = await tx
            .select({
              spent: sql<string>`coalesce(sum(case when ${transactions.kind} = 'expense' then ${transactions.amountCents} else 0 end), 0)`,
              credited: sql<string>`coalesce(sum(case when ${transactions.kind} = 'income' then ${transactions.amountCents} else 0 end), 0)`,
            })
            .from(transactions)
            .where(and(eq(transactions.walletId, w.id), gte(transactions.occurredOn, monthStart), lte(transactions.occurredOn, today)));
          benefit = { spentCents: Number(m?.spent ?? 0), creditedCents: Number(m?.credited ?? 0) };
        }
        all.push({
          id: w.id,
          name: w.name,
          balanceCents,
          isDefault: w.id === def,
          canDelete: !used.has(w.id) && w.id !== def,
          card,
          benefit,
        });
      }
      const money = all.filter((a) => !a.card && !a.benefit);
      return {
        items: all,
        totalCents: money.reduce((n, a) => n + a.balanceCents, 0),
        benefitCents: all.reduce((n, a) => n + (a.benefit ? a.balanceCents : 0), 0),
        cardsOwedCents: all.reduce((n, a) => n + (a.card?.owedCents ?? 0), 0),
        asOf: today,
      };
    });
  });

  app.post('/api/accounts', async (req, reply) => {
    const body = z
      .object({
        name: nameSchema,
        balanceCents: z.number().int().min(-LIMIT).max(LIMIT).default(0),
        card: z.object({ closingDay: z.number().int().min(1).max(28), dueDay: z.number().int().min(1).max(28) }).optional(),
        benefit: z.boolean().default(false),
      })
      .parse(req.body);
    if (body.card && body.benefit) throw new HttpError(400, 'invalid_account');
    const created = await withUser(req.userId, async (tx) => {
      const [row] = await tx.select({ n: count() }).from(wallets);
      if ((row?.n ?? 0) >= MAX_ACCOUNTS) throw new HttpError(409, 'too_many_accounts');
      const [w] = await tx
        .insert(wallets)
        .values({
          userId: req.userId,
          kind: 'personal',
          name: body.name,
          openingCents: body.card ? 0 : body.balanceCents,
          isBenefit: body.benefit,
          cardClosingDay: body.card?.closingDay ?? null,
          cardDueDay: body.card?.dueDay ?? null,
        })
        .returning({ id: wallets.id, name: wallets.name });
      return w!;
    });
    reply.code(201);
    return created;
  });

  app.patch('/api/accounts/:id', async (req) => {
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const { name, card } = z
      .object({ name: nameSchema, card: z.object({ closingDay: z.number().int().min(1).max(28), dueDay: z.number().int().min(1).max(28) }).optional() })
      .parse(req.body);
    await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select({ c: wallets.cardClosingDay }).from(wallets).where(eq(wallets.id, id)).limit(1);
      const set = card && cur?.c !== null && cur?.c !== undefined ? { name, cardClosingDay: card.closingDay, cardDueDay: card.dueDay } : { name };
      const res = await tx.update(wallets).set(set).where(eq(wallets.id, id)).returning({ id: wallets.id });
      if (res.length === 0) throw new HttpError(404, 'not_found');
    });
    return { ok: true };
  });

  app.delete('/api/accounts/:id', async (req) => {
    const id = uuidSchema.parse((req.params as { id: string }).id);
    await withUser(req.userId, async (tx) => {
      const [w] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, id)).limit(1);
      if (!w) throw new HttpError(404, 'not_found');
      if ((await defaultWalletId(tx)) === id) throw new HttpError(409, 'account_is_default');
      const [c1] = await tx.select({ n: count() }).from(transactions).where(eq(transactions.walletId, id));
      const [c2] = await tx
        .select({ n: count() })
        .from(transfers)
        .where(or(eq(transfers.fromWalletId, id), eq(transfers.toWalletId, id)));
      if ((c1?.n ?? 0) > 0 || (c2?.n ?? 0) > 0) throw new HttpError(409, 'account_has_activity');
      try {
        await tx.delete(wallets).where(eq(wallets.id, id));
      } catch {
        throw new HttpError(409, 'account_has_activity');
      }
    });
    return { ok: true };
  });

  // "Esta conta tem X hoje": acerta o saldo de partida só desta conta.
  app.post('/api/accounts/:id/balance', async (req) => {
    const id = uuidSchema.parse((req.params as { id: string }).id);
    const { balanceCents } = z.object({ balanceCents: z.number().int().min(-LIMIT).max(LIMIT) }).parse(req.body);
    const today = todayIn(app.config.TIMEZONE);
    await withUser(req.userId, async (tx) => {
      await lockData(tx, req.userId);
      const [w] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, id)).limit(1);
      if (!w) throw new HttpError(404, 'not_found');
      await setBalance(tx, balanceCents, today, id);
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'balance.set', ip: req.ip }, req.log);
    return { balanceCents, asOf: today };
  });

  app.get('/api/transfers', async (req) =>
    withUser(req.userId, async (tx) => ({
      items: await tx
        .select({
          id: transfers.id,
          fromId: transfers.fromWalletId,
          toId: transfers.toWalletId,
          amountCents: transfers.amountCents,
          occurredOn: transfers.occurredOn,
          note: transfers.note,
        })
        .from(transfers)
        .orderBy(desc(transfers.occurredOn), desc(transfers.createdAt))
        .limit(30),
    })),
  );

  app.post('/api/transfers', async (req, reply) => {
    const body = z
      .object({
        fromId: uuidSchema,
        toId: uuidSchema,
        amountCents: z.number().int().min(1).max(LIMIT),
        occurredOn: dateSchema.optional(),
        note: z.string().trim().max(120).optional(),
      })
      .parse(req.body);
    if (body.fromId === body.toId) throw new HttpError(400, 'same_account');
    const created = await withUser(req.userId, async (tx) => {
      const found = await tx.select({ id: wallets.id }).from(wallets).where(or(eq(wallets.id, body.fromId), eq(wallets.id, body.toId)));
      if (found.length !== 2) throw new HttpError(404, 'not_found');
      const [t] = await tx
        .insert(transfers)
        .values({
          userId: req.userId,
          fromWalletId: body.fromId,
          toWalletId: body.toId,
          amountCents: body.amountCents,
          occurredOn: body.occurredOn ?? todayIn(app.config.TIMEZONE),
          note: body.note || null,
        })
        .returning({ id: transfers.id });
      return t!;
    });
    reply.code(201);
    return created;
  });

  app.delete('/api/transfers/:id', async (req) => {
    const id = uuidSchema.parse((req.params as { id: string }).id);
    await withUser(req.userId, async (tx) => {
      const res = await tx.delete(transfers).where(and(eq(transfers.id, id))).returning({ id: transfers.id });
      if (res.length === 0) throw new HttpError(404, 'not_found');
    });
    return { ok: true };
  });
}
