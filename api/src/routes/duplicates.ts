import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { audit } from '../lib/audit.js';
import { uuidSchema } from '../lib/http.js';
import { findDuplicates, mergeDuplicates } from '../lib/duplicates.js';

export async function duplicateRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/duplicates', async (req) =>
    withUser(req.userId, async (tx) => ({
      items: (await findDuplicates(tx)).slice(0, 300).map(({ keep, drop }) => ({
        dropId: drop.id,
        date: drop.occurredOn,
        kind: drop.kind,
        amountCents: drop.amountCents,
        manualDescription: drop.description,
        statementDescription: keep.description,
      })),
    })),
  );

  app.post('/api/duplicates/merge', async (req) => {
    const { ids } = z.object({ ids: z.array(uuidSchema).min(1).max(300) }).parse(req.body);
    const removed = await withUser(req.userId, (tx) => mergeDuplicates(tx, ids));
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'transactions.duplicates_merged', ip: req.ip }, req.log);
    return { removed };
  });

  // Arruma tudo sozinho. O app chama isto ao abrir, então ninguém precisa ajustar nada à mão.
  app.post('/api/duplicates/auto', async (req) => {
    const removed = await withUser(req.userId, (tx) => mergeDuplicates(tx));
    if (removed > 0) await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'transactions.duplicates_auto_merged', ip: req.ip }, req.log);
    return { removed };
  });
}
