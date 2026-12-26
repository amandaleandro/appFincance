import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lockData } from '../db/client.js';
import { audit } from '../lib/audit.js';
import { balanceAsOf, setBalance } from '../lib/balance.js';
import { todayIn } from '../lib/dates.js';

const LIMIT = 1_000_000_000;

export async function balanceRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/balance', async (req) => {
    const today = todayIn(app.config.TIMEZONE);
    return withUser(req.userId, async (tx) => ({ balanceCents: await balanceAsOf(tx, today), asOf: today }));
  });

  // "Meu saldo hoje é X": o app acerta o saldo de partida e passa a somar a partir daí.
  app.post('/api/balance', async (req) => {
    const { balanceCents } = z.object({ balanceCents: z.number().int().min(-LIMIT).max(LIMIT) }).parse(req.body);
    const today = todayIn(app.config.TIMEZONE);
    const result = await withUser(req.userId, async (tx) => {
      await lockData(tx, req.userId); // o total soma todas as contas: espera acertos em qualquer uma delas
      return setBalance(tx, balanceCents, today);
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'balance.set', ip: req.ip }, req.log);
    return { balanceCents: result, asOf: today };
  });
}
