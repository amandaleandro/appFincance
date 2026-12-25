import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { users } from '../db/schema.js';
import { audit } from '../lib/audit.js';

export async function settingsRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/settings', async (req) => {
    const [u] = await withUser(req.userId, (tx) =>
      tx.select({ planningScope: users.planningScope }).from(users).where(eq(users.id, req.userId)).limit(1),
    );
    return { planningScope: u?.planningScope ?? 'all' };
  });

  app.patch('/api/settings', async (req) => {
    const body = z.object({ planningScope: z.enum(['all', 'personal']) }).parse(req.body);
    await withUser(req.userId, (tx) => tx.update(users).set(body).where(eq(users.id, req.userId)));
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'settings.update', ip: req.ip, meta: body }, req.log);
    return body;
  });
}
