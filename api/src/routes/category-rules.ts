import { asc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { categories, categoryRules, transactions } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { ruleKey } from '../lib/categorize.js';
import { HttpError, idParams, uuidSchema } from '../lib/http.js';

export async function categoryRuleRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/category-rules', async (req) => {
    const items = await withUser(req.userId, (tx) =>
      tx
        .select({ id: categoryRules.id, pattern: categoryRules.pattern, categoryId: categoryRules.categoryId, categoryName: categories.name })
        .from(categoryRules)
        .innerJoin(categories, eq(categories.id, categoryRules.categoryId))
        .orderBy(asc(categoryRules.pattern)),
    );
    return { items };
  });

  // "Sempre classificar assim": aprende a partir de um lançamento já categorizado.
  app.post('/api/category-rules', async (req, reply) => {
    const { transactionId } = z.object({ transactionId: uuidSchema }).parse(req.body);
    const rule = await withUser(req.userId, async (tx) => {
      const [t] = await tx.select().from(transactions).where(eq(transactions.id, transactionId)).limit(1);
      if (!t) throw new HttpError(404, 'not_found');
      if (!t.categoryId) throw new HttpError(422, 'no_category');
      const pattern = ruleKey(t.description);
      if (!pattern) throw new HttpError(422, 'description_too_short');
      const [row] = await tx
        .insert(categoryRules)
        .values({ userId: req.userId, pattern, categoryId: t.categoryId })
        .onConflictDoUpdate({ target: [categoryRules.userId, categoryRules.pattern], set: { categoryId: t.categoryId } })
        .returning({ id: categoryRules.id, pattern: categoryRules.pattern, categoryId: categoryRules.categoryId });
      return row!;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'category_rule.save', entity: 'category_rule', entityId: rule.id, ip: req.ip }, req.log);
    return reply.code(201).send(rule);
  });

  app.delete('/api/category-rules/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const gone = await withUser(req.userId, (tx) => tx.delete(categoryRules).where(eq(categoryRules.id, id)).returning({ id: categoryRules.id }));
    if (gone.length === 0) throw new HttpError(404, 'not_found');
    return reply.code(204).send();
  });
}
