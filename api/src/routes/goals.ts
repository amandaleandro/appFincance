import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { goalContributions, goals } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { todayIn } from '../lib/dates.js';
import { centsSchema, dateSchema, HttpError, idParams, omitUser, uuidSchema } from '../lib/http.js';
import { monthlyNeeded, monthsLeft } from '../lib/planning.js';
import { spendingAverages } from './budget.js';

const createBody = z.object({
  name: z.string().trim().min(1).max(120),
  targetCents: centsSchema.min(1),
  targetDate: dateSchema,
});
const patchBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    targetCents: centsSchema.min(1).optional(),
    targetDate: dateSchema.optional(),
    status: z.enum(['active', 'archived']).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, 'nada para alterar');

export async function goalRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/goals', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    const thisMonth = today.slice(0, 7);
    return withUser(req.userId, async (tx) => {
      const rows = await tx.select().from(goals).orderBy(asc(goals.status), asc(goals.targetDate));
      const ids = rows.map((g) => g.id);
      const contribs = ids.length
        ? await tx
            .select()
            .from(goalContributions)
            .where(inArray(goalContributions.goalId, ids))
            .orderBy(desc(goalContributions.contributedOn), desc(goalContributions.createdAt))
        : [];

      const items = rows.map((g) => {
        const mine = contribs.filter((c) => c.goalId === g.id);
        const savedCents = mine.reduce((a, c) => a + c.amountCents, 0);
        const remainingCents = Math.max(0, g.targetCents - savedCents);
        const months = monthsLeft(today, g.targetDate);
        return {
          ...omitUser(g),
          savedCents,
          remainingCents,
          reached: savedCents >= g.targetCents,
          monthsLeft: months,
          monthlyNeededCents: monthlyNeeded(remainingCents, months),
          contributedThisMonthCents: mine
            .filter((c) => c.contributedOn.startsWith(thisMonth))
            .reduce((a, c) => a + c.amountCents, 0),
          contributions: mine.slice(0, 200).map((c) => ({ id: c.id, amountCents: c.amountCents, contributedOn: c.contributedOn })),
        };
      });

      // Plano: o que as metas ativas pedem por mês x a sobra média da carteira Pessoal.
      const active = items.filter((g) => g.status === 'active' && !g.reached);
      const avg = await spendingAverages(tx, req.userId, today);
      return {
        items,
        plan: {
          totalMonthlyNeededCents: active.reduce((a, g) => a + (g.monthlyNeededCents ?? 0), 0),
          hasExpiredGoal: active.some((g) => g.monthlyNeededCents === null),
          basisMonths: avg.basisMonths,
          averageSurplusCents: avg.basisMonths ? avg.avgIncomeCents - avg.avgExpenseCents : null,
        },
      };
    });
  });

  app.post('/api/goals', async (req, reply) => {
    const body = createBody.parse(req.body);
    if (body.targetDate < todayIn(app.config.TIMEZONE)) throw new HttpError(400, 'validation');
    const [row] = await withUser(req.userId, (tx) =>
      tx.insert(goals).values({ userId: req.userId, ...body }).returning({ id: goals.id }),
    );
    if (!row) throw new HttpError(500, 'internal');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.create', entity: 'goal', entityId: row.id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: row.id });
  });

  app.patch('/api/goals/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = patchBody.parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [updated] = await tx.update(goals).set(body).where(eq(goals.id, id)).returning();
      if (!updated) throw new HttpError(404, 'not_found');
      return updated;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.update', entity: 'goal', entityId: id, ip: req.ip }, req.log);
    return omitUser(row);
  });

  app.post('/api/goals/:id/contributions', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ amountCents: centsSchema.min(1), contributedOn: dateSchema.optional() }).parse(req.body);
    const created = await withUser(req.userId, async (tx) => {
      const [goal] = await tx.select().from(goals).where(eq(goals.id, id)).for('share');
      if (!goal) throw new HttpError(404, 'not_found');
      if (goal.status === 'archived') throw new HttpError(409, 'goal_archived');
      const [row] = await tx
        .insert(goalContributions)
        .values({
          userId: req.userId,
          goalId: id,
          amountCents: body.amountCents,
          contributedOn: body.contributedOn ?? todayIn(app.config.TIMEZONE),
        })
        .returning({ id: goalContributions.id });
      return row;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.contribute', entity: 'goal', entityId: id, ip: req.ip }, req.log);
    return reply.code(201).send({ id: created?.id });
  });

  app.patch('/api/goals/:id/contributions/:contributionId', async (req) => {
    const { id, contributionId } = z.object({ id: uuidSchema, contributionId: uuidSchema }).parse(req.params);
    const body = z
      .object({ amountCents: centsSchema.min(1).optional(), contributedOn: dateSchema.optional() })
      .refine((b) => Object.keys(b).length > 0, 'nada para alterar')
      .parse(req.body);
    const rows = await withUser(req.userId, (tx) =>
      tx
        .update(goalContributions)
        .set(body)
        .where(and(eq(goalContributions.id, contributionId), eq(goalContributions.goalId, id)))
        .returning({ id: goalContributions.id }),
    );
    if (rows.length === 0) throw new HttpError(404, 'not_found');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.contribution_updated', entity: 'goal', entityId: id, ip: req.ip }, req.log);
    return { id: contributionId };
  });

  // Apaga a meta e os aportes dela.
  app.delete('/api/goals/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [row] = await tx.select({ id: goals.id }).from(goals).where(eq(goals.id, id)).for('update');
      if (!row) throw new HttpError(404, 'not_found');
      await tx.delete(goalContributions).where(eq(goalContributions.goalId, id));
      await tx.delete(goals).where(eq(goals.id, id));
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.delete', entity: 'goal', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  app.delete('/api/goals/:id/contributions/:contributionId', async (req, reply) => {
    const { id, contributionId } = z.object({ id: uuidSchema, contributionId: uuidSchema }).parse(req.params);
    const removed = await withUser(req.userId, (tx) =>
      tx
        .delete(goalContributions)
        .where(and(eq(goalContributions.id, contributionId), eq(goalContributions.goalId, id)))
        .returning({ id: goalContributions.id }),
    );
    if (removed.length === 0) throw new HttpError(404, 'not_found');
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'goal.contribution_removed', entity: 'goal', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });
}

