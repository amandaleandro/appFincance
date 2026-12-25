import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { investmentMovements, investments, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { todayIn } from '../lib/dates.js';
import { centsSchema, dateSchema, HttpError, idParams, omitUser, uuidSchema } from '../lib/http.js';

const createBody = z.object({ name: z.string().trim().min(1).max(120), kind: z.string().trim().max(40).nullish() });
const patchBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    kind: z.string().trim().max(40).nullable().optional(),
    status: z.enum(['active', 'archived']).optional(),
    currentCents: centsSchema.optional(), // "valor hoje"; pode ser 0 (resgatou tudo)
  })
  .refine((b) => Object.keys(b).length > 0, 'nada para alterar');

/**
 * Investimentos sem tipo fixo: ela registra o que aplicou e resgatou, e informa o "valor hoje"
 * quando quiser. O rendimento é a diferença. Não mexe nas carteiras (o extrato já traz a aplicação).
 */
export async function investmentRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/investments', async (req) => {
    return withUser(req.userId, async (tx) => {
      const rows = await tx.select().from(investments).orderBy(asc(investments.status), asc(investments.name));
      const ids = rows.map((r) => r.id);
      const moves = ids.length
        ? await tx
            .select()
            .from(investmentMovements)
            .where(inArray(investmentMovements.investmentId, ids))
            .orderBy(desc(investmentMovements.movedOn), desc(investmentMovements.createdAt))
        : [];
      const items = rows.map((r) => {
        const mine = moves.filter((m) => m.investmentId === r.id);
        const investedCents = mine.reduce((a, m) => a + (m.kind === 'deposit' ? m.amountCents : -m.amountCents), 0);
        const valueCents = r.currentCents ?? Math.max(0, investedCents);
        return {
          ...omitUser(r),
          investedCents,
          valueCents,
          // sem "valor hoje" informado, não inventamos rendimento
          yieldCents: r.currentCents === null ? null : valueCents - investedCents,
          movements: mine.slice(0, 200).map((m) => ({ id: m.id, kind: m.kind, amountCents: m.amountCents, movedOn: m.movedOn, walletId: m.walletId })),
        };
      });
      const active = items.filter((i) => i.status === 'active');
      return {
        items,
        total: {
          investedCents: active.reduce((a, i) => a + i.investedCents, 0),
          valueCents: active.reduce((a, i) => a + i.valueCents, 0),
        },
      };
    });
  });

  app.post('/api/investments', async (req, reply) => {
    const body = createBody.parse(req.body);
    const [row] = await withUser(req.userId, (tx) =>
      tx.insert(investments).values({ userId: req.userId, name: body.name, kind: body.kind || null }).returning({ id: investments.id }),
    );
    if (!row) throw new HttpError(500, 'internal');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'investment.create', entity: 'investment', entityId: row.id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: row.id });
  });

  app.patch('/api/investments/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = patchBody.parse(req.body);
    const set = {
      ...body,
      ...(body.currentCents !== undefined ? { currentOn: todayIn(app.config.TIMEZONE) } : {}),
    };
    const row = await withUser(req.userId, async (tx) => {
      const [updated] = await tx.update(investments).set(set).where(eq(investments.id, id)).returning();
      if (!updated) throw new HttpError(404, 'not_found');
      return updated;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'investment.update', entity: 'investment', entityId: id, ip: req.ip }, req.log);
    return omitUser(row);
  });

  app.post('/api/investments/:id/movements', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({ kind: z.enum(['deposit', 'withdrawal']), amountCents: centsSchema.min(1), movedOn: dateSchema.optional(), walletId: uuidSchema.optional() })
      .parse(req.body);
    const created = await withUser(req.userId, async (tx) => {
      const [inv] = await tx.select().from(investments).where(eq(investments.id, id)).for('share');
      if (!inv) throw new HttpError(404, 'not_found');
      if (inv.status === 'archived') throw new HttpError(409, 'investment_archived');
      if (body.walletId) {
        const [w] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, body.walletId)).limit(1);
        if (!w) throw new HttpError(404, 'not_found');
      }
      const [row] = await tx
        .insert(investmentMovements)
        .values({
          userId: req.userId,
          walletId: body.walletId ?? null,
          investmentId: id,
          kind: body.kind,
          amountCents: body.amountCents,
          movedOn: body.movedOn ?? todayIn(app.config.TIMEZONE),
        })
        .returning({ id: investmentMovements.id });
      return row;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: `investment.${body.kind}`, entity: 'investment', entityId: id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: created?.id });
  });

  app.patch('/api/investments/:id/movements/:movementId', async (req) => {
    const { id, movementId } = z.object({ id: uuidSchema, movementId: uuidSchema }).parse(req.params);
    const body = z
      .object({ kind: z.enum(['deposit', 'withdrawal']).optional(), amountCents: centsSchema.min(1).optional(), movedOn: dateSchema.optional() })
      .refine((b) => Object.keys(b).length > 0, 'nada para alterar')
      .parse(req.body);
    const rows = await withUser(req.userId, (tx) =>
      tx
        .update(investmentMovements)
        .set(body)
        .where(and(eq(investmentMovements.id, movementId), eq(investmentMovements.investmentId, id)))
        .returning({ id: investmentMovements.id }),
    );
    if (rows.length === 0) throw new HttpError(404, 'not_found');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'investment.movement_updated', entity: 'investment', entityId: id, ip: req.ip }, req.log);
    return { id: movementId };
  });

  // Apaga o investimento e o histórico dele. Não mexe nas carteiras.
  app.delete('/api/investments/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [row] = await tx.select({ id: investments.id }).from(investments).where(eq(investments.id, id)).for('update');
      if (!row) throw new HttpError(404, 'not_found');
      await tx.delete(investmentMovements).where(eq(investmentMovements.investmentId, id));
      await tx.delete(investments).where(eq(investments.id, id));
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'investment.delete', entity: 'investment', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  app.delete('/api/investments/:id/movements/:movementId', async (req, reply) => {
    const { id, movementId } = z.object({ id: uuidSchema, movementId: uuidSchema }).parse(req.params);
    const removed = await withUser(req.userId, (tx) =>
      tx
        .delete(investmentMovements)
        .where(and(eq(investmentMovements.id, movementId), eq(investmentMovements.investmentId, id)))
        .returning({ id: investmentMovements.id }),
    );
    if (removed.length === 0) throw new HttpError(404, 'not_found');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'investment.movement_removed', entity: 'investment', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });
}
