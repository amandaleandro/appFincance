import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pushSubscriptions } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/http.js';
import { isAllowedEndpoint, loadVapid, makeSender, type Sender } from '../lib/push.js';

const subscribeBody = z.object({
  endpoint: z.string().max(600),
  keys: z.object({ p256dh: z.string().min(20).max(200), auth: z.string().min(8).max(100) }),
});

export async function pushRoutes(app: FastifyInstance, opts: { sender?: Sender }) {
  const { withUser } = app.database;
  const vapid = await loadVapid(app.database);
  const sender = opts.sender ?? makeSender(vapid, app.config.ORIGIN);

  app.get('/api/push/key', async () => ({ publicKey: vapid.publicKey }));

  app.get('/api/push/status', async (req) => withUser(req.userId, async (tx) => ({ devices: (await tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions)).length })));

  app.post('/api/push/subscribe', async (req) => {
    const b = subscribeBody.parse(req.body);
    if (!isAllowedEndpoint(b.endpoint)) throw new HttpError(400, 'bad_request');
    await withUser(req.userId, async (tx) => {
      await tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, b.endpoint));
      await tx.insert(pushSubscriptions).values({ userId: req.userId, endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth });
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'push.subscribe', ip: req.ip }, req.log);
    return { ok: true };
  });

  app.delete('/api/push/subscribe', async (req) => {
    const { endpoint } = z.object({ endpoint: z.string().max(600) }).parse(req.body);
    await withUser(req.userId, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint)));
    return { ok: true };
  });

  // Manda uma notificação de teste para os aparelhos da própria pessoa.
  app.post('/api/push/test', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
    const subs = await withUser(req.userId, (tx) => tx.select().from(pushSubscriptions));
    if (subs.length === 0) throw new HttpError(409, 'no_push_device');
    let sent = 0;
    for (const s of subs) {
      try {
        await sender({ endpoint: s.endpoint, p256dh: s.p256dh, auth: s.auth }, { title: 'Tudo certo!', body: 'Os lembretes de vencimento chegam assim.', url: '/' });
        sent++;
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) await withUser(req.userId, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, s.endpoint)));
      }
    }
    if (sent === 0) throw new HttpError(502, 'push_failed');
    return { sent };
  });
}
