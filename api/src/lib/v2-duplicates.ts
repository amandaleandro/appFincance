import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { entries } from '../db/schema.js';

type Row = typeof entries.$inferSelect;
export interface DupPair {
  keep: Row;
  drop: Row;
}

/**
 * Lançamentos repetidos: um veio do extrato do banco (`stmt:`), o outro foi digitado ou veio do Notas
 * (sem identificador), na mesma conta, data e valor. Cada linha do extrato casa com no máximo um manual,
 * então dois gastos iguais no mesmo dia só somem se o extrato também trouxe dois.
 */
export async function findDuplicates(tx: Tx): Promise<DupPair[]> {
  const rows = await tx
    .select()
    .from(entries)
    .where(and(eq(entries.kind, 'normal'), sql`(${entries.externalId} like 'stmt:%' or ${entries.externalId} is null)`));
  const bank = new Map<string, Row[]>();
  const manual: Row[] = [];
  for (const r of rows) {
    if (r.externalId) {
      if (r.keepSeparate) continue; // a pessoa disse que não é o mesmo lançamento
      const k = `${r.accountId}|${r.occurredOn}|${r.amountCents}`;
      bank.set(k, [...(bank.get(k) ?? []), r]);
    } else manual.push(r);
  }
  const out: DupPair[] = [];
  for (const m of manual.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())) {
    const keep = bank.get(`${m.accountId}|${m.occurredOn}|${m.amountCents}`)?.shift();
    if (keep) out.push({ keep, drop: m });
  }
  return out;
}

/** Fica o do extrato; a categoria escolhida à mão passa para ele. Sem `only`, arruma todos. */
export async function mergeDuplicates(tx: Tx, only?: string[]): Promise<number> {
  const want = only ? new Set(only) : undefined;
  let n = 0;
  for (const p of await findDuplicates(tx)) {
    if (want && !want.has(p.drop.id)) continue;
    if (!p.keep.categoryId && p.drop.categoryId) await tx.update(entries).set({ categoryId: p.drop.categoryId }).where(eq(entries.id, p.keep.id));
    await tx.delete(entries).where(and(eq(entries.id, p.drop.id), isNull(entries.externalId)));
    n++;
  }
  return n;
}
