import { and, asc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { transactions, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { addDays, daysBetween } from '../lib/dates.js';
import { HttpError, uuidSchema } from '../lib/http.js';
import { MAX_STATEMENT_CHARS, parseStatement, type StatementEntry } from '../lib/statement.js';

/** Quantos dias de diferença ainda contam como o "mesmo" lançamento (data do banco x data lançada). */
const MATCH_WINDOW_DAYS = 3;

type Status = 'new' | 'duplicate' | 'match';
interface PlanItem {
  entry: StatementEntry;
  kind: 'income' | 'expense';
  cents: number;
  status: Status;
  match?: { id: string; occurredOn: string; description: string };
}

const body = z.object({ walletId: uuidSchema, content: z.string().min(1).max(MAX_STATEMENT_CHARS) });
const confirmBody = body.extend({
  overrides: z.record(z.string().max(100), z.enum(['new', 'skip'])).default({}),
});

const externalId = (fitid: string) => `stmt:${fitid}`;

/**
 * Cruza o extrato com o que já existe na carteira:
 * - duplicate: o identificador do banco já foi importado;
 * - match: há um lançamento manual igual (tipo e valor) até 3 dias de diferença, ainda sem vínculo;
 * - new: não existe nada parecido.
 * Cada lançamento manual concilia com no máximo uma linha do extrato.
 */
async function buildPlan(tx: Tx, walletId: string, entries: StatementEntry[]): Promise<PlanItem[]> {
  const [wallet] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, walletId)).limit(1);
  if (!wallet) throw new HttpError(404, 'not_found');

  const known = new Set(
    (
      await tx
        .select({ e: transactions.externalId })
        .from(transactions)
        .where(
          and(
            eq(transactions.walletId, walletId),
            inArray(transactions.externalId, entries.map((e) => externalId(e.fitid))),
          ),
        )
    ).map((r) => r.e),
  );

  const dates = entries.map((e) => e.date).sort();
  const candidates = await tx
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.walletId, walletId),
        eq(transactions.source, 'manual'),
        isNull(transactions.externalId),
        gte(transactions.occurredOn, addDays(dates[0]!, -MATCH_WINDOW_DAYS)),
        lte(transactions.occurredOn, addDays(dates[dates.length - 1]!, MATCH_WINDOW_DAYS)),
      ),
    )
    .orderBy(asc(transactions.createdAt));
  const used = new Set<string>();

  const items: PlanItem[] = entries.map((entry) => ({
    entry,
    kind: entry.amountCents < 0 ? 'expense' : 'income',
    cents: Math.abs(entry.amountCents),
    status: known.has(externalId(entry.fitid)) ? 'duplicate' : 'new',
  }));

  for (const item of [...items].sort((a, b) => a.entry.date.localeCompare(b.entry.date))) {
    if (item.status !== 'new') continue;
    let best: (typeof candidates)[number] | undefined;
    let bestDiff = Infinity;
    for (const c of candidates) {
      if (used.has(c.id) || c.kind !== item.kind || c.amountCents !== item.cents) continue;
      const diff = Math.abs(daysBetween(c.occurredOn, item.entry.date));
      if (diff <= MATCH_WINDOW_DAYS && diff < bestDiff) {
        best = c;
        bestDiff = diff;
      }
    }
    if (best) {
      used.add(best.id);
      item.status = 'match';
      item.match = { id: best.id, occurredOn: best.occurredOn, description: best.description };
    }
  }
  return items;
}

const count = (items: PlanItem[], status: Status) => items.filter((i) => i.status === status).length;

export async function importRoutes(app: FastifyInstance) {
  const { withUser } = app.database;
  const route = {
    bodyLimit: MAX_STATEMENT_CHARS * 2 + 10_000,
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  };

  // Prévia: não grava nada.
  app.post('/api/imports/preview', route, async (req) => {
    const b = body.parse(req.body);
    const { format, entries } = parseStatement(b.content);
    const items = await withUser(req.userId, (tx) => buildPlan(tx, b.walletId, entries));
    return {
      format,
      total: items.length,
      counts: { new: count(items, 'new'), duplicate: count(items, 'duplicate'), match: count(items, 'match') },
      items: items.map((i) => ({
        fitid: i.entry.fitid,
        date: i.entry.date,
        kind: i.kind,
        amountCents: i.cents,
        memo: i.entry.memo,
        status: i.status,
        match: i.match ?? null,
      })),
    };
  });

  // Confirmação: refaz o cruzamento no servidor (nunca confia na prévia) e aplica tudo numa transação.
  // Idempotente: importar o mesmo arquivo de novo cai em "duplicate".
  app.post('/api/imports/confirm', route, async (req) => {
    const b = confirmBody.parse(req.body);
    const { entries } = parseStatement(b.content);

    const result = await withUser(req.userId, async (tx) => {
      const items = await buildPlan(tx, b.walletId, entries);
      let imported = 0;
      let reconciled = 0;
      let skipped = 0;
      for (const item of items) {
        const override = b.overrides[item.entry.fitid];
        if (item.status === 'duplicate') continue;
        if (override === 'skip') {
          skipped++;
          continue;
        }
        if (item.status === 'match' && override !== 'new' && item.match) {
          const updated = await tx
            .update(transactions)
            .set({ externalId: externalId(item.entry.fitid) })
            .where(and(eq(transactions.id, item.match.id), isNull(transactions.externalId)))
            .returning({ id: transactions.id });
          if (updated.length > 0) reconciled++;
          continue;
        }
        const res = await tx.execute(sql`
          insert into transactions (user_id, wallet_id, kind, amount_cents, occurred_on, description, source, external_id)
          values (${req.userId}, ${b.walletId}, ${item.kind}, ${item.cents}, ${item.entry.date}::date,
                  ${item.entry.memo || (item.kind === 'income' ? 'Entrada' : 'Saída')}, 'import', ${externalId(item.entry.fitid)})
          on conflict (user_id, wallet_id, external_id) where external_id is not null do nothing
          returning id`);
        if (res.rows.length > 0) imported++;
      }
      return { imported, reconciled, skipped, duplicates: count(items, 'duplicate') };
    });

    await audit(app.database, { userId: req.userId, action: 'import.confirm', ip: req.ip, meta: result }, req.log);
    return result;
  });
}
