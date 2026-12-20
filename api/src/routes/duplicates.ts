import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { transactions } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { uuidSchema } from '../lib/http.js';

/**
 * Lançamentos repetidos: um veio do extrato (tem id do banco) e outro foi digitado ou colado do Notas
 * (sem id), na mesma conta, data, tipo e valor. Mantemos o do extrato e removemos o manual.
 */
export async function duplicateRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  async function pairs(tx: Parameters<Parameters<typeof withUser>[1]>[0]) {
    const rows = await tx
      .select()
      .from(transactions)
      .where(or2());
    const bank = new Map<string, typeof rows>();
    const manual: typeof rows = [];
    for (const r of rows) {
      if (r.externalId) {
        const k = `${r.walletId}|${r.occurredOn}|${r.kind}|${r.amountCents}`;
        bank.set(k, [...(bank.get(k) ?? []), r]);
      } else if (r.source === 'manual') manual.push(r);
    }
    const out: { keep: (typeof rows)[number]; drop: (typeof rows)[number] }[] = [];
    for (const m of manual.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
      const k = `${m.walletId}|${m.occurredOn}|${m.kind}|${m.amountCents}`;
      const candidates = bank.get(k);
      const keep = candidates?.shift();
      if (keep) out.push({ keep, drop: m });
    }
    return out;
  }
  // só considera quem tem par possível: reduz o volume lido
  const or2 = () => sql`(${isNotNull(transactions.externalId)} or ${and(isNull(transactions.externalId), eq(transactions.source, 'manual'))})`;

  app.get('/api/duplicates', async (req) =>
    withUser(req.userId, async (tx) => ({
      items: (await pairs(tx)).slice(0, 300).map(({ keep, drop }) => ({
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
    const removed = await withUser(req.userId, async (tx) => {
      const ok = new Map((await pairs(tx)).map((p) => [p.drop.id, p]));
      let n = 0;
      for (const id of ids) {
        const p = ok.get(id);
        if (!p) continue; // só remove o que ainda é um repetido de verdade
        if (!p.keep.categoryId && p.drop.categoryId) await tx.update(transactions).set({ categoryId: p.drop.categoryId }).where(eq(transactions.id, p.keep.id));
        await tx.delete(transactions).where(and(eq(transactions.id, id), isNull(transactions.externalId)));
        n++;
      }
      return n;
    });
    await audit(app.database, { userId: req.userId, action: 'transactions.duplicates_merged', ip: req.ip }, req.log);
    return { removed };
  });
}
