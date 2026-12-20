import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { transactions } from '../db/schema.js';

type Row = typeof transactions.$inferSelect;
export interface DupPair {
  keep: Row;
  drop: Row;
}

/**
 * Lançamentos repetidos: um veio do extrato (tem id do banco) e outro foi digitado ou colado do Notas
 * (sem id), na mesma conta, data, tipo e valor. Cada lançamento do extrato casa com no máximo um manual,
 * então dois gastos iguais no mesmo dia só somem se o extrato também trouxe dois.
 */
export async function findDuplicates(tx: Tx): Promise<DupPair[]> {
  const rows = await tx
    .select()
    .from(transactions)
    .where(sql`(${isNotNull(transactions.externalId)} or ${and(isNull(transactions.externalId), eq(transactions.source, 'manual'))})`);
  const bank = new Map<string, Row[]>();
  const manual: Row[] = [];
  for (const r of rows) {
    if (r.externalId) {
      if (r.keepSeparate) continue; // a pessoa disse que não é o mesmo lançamento
      const k = `${r.walletId}|${r.occurredOn}|${r.kind}|${r.amountCents}`;
      bank.set(k, [...(bank.get(k) ?? []), r]);
    } else manual.push(r);
  }
  const out: DupPair[] = [];
  for (const m of manual.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const keep = bank.get(`${m.walletId}|${m.occurredOn}|${m.kind}|${m.amountCents}`)?.shift();
    if (keep) out.push({ keep, drop: m });
  }
  return out;
}

/** Remove o digitado e fica o do extrato (a categoria escolhida à mão passa para ele). Sem `only`, arruma todos. */
export async function mergeDuplicates(tx: Tx, only?: string[]): Promise<number> {
  const want = only ? new Set(only) : undefined;
  let n = 0;
  for (const p of await findDuplicates(tx)) {
    if (want && !want.has(p.drop.id)) continue;
    if (!p.keep.categoryId && p.drop.categoryId) await tx.update(transactions).set({ categoryId: p.drop.categoryId }).where(eq(transactions.id, p.keep.id));
    await tx.delete(transactions).where(and(eq(transactions.id, p.drop.id), isNull(transactions.externalId)));
    n++;
  }
  return n;
}
