import { eq, sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { wallets } from '../db/schema.js';

const num = (v: unknown) => Number(v ?? 0);

/** Saldo da(s) conta(s) até `on`: saldo de partida + entradas − saídas − aplicações + resgates. */
export async function balanceAsOf(tx: Tx, on: string): Promise<number> {
  const rows = (
    await tx.execute(sql`
      select
        (select coalesce(sum(opening_cents), 0) from wallets) as opening,
        (select coalesce(sum(case when kind = 'income' then amount_cents else -amount_cents end), 0)
           from transactions where occurred_on <= ${on}::date) as flow,
        (select coalesce(sum(case when kind = 'deposit' then -amount_cents else amount_cents end), 0)
           from investment_movements where moved_on <= ${on}::date) as invested`)
  ).rows[0] as Record<string, unknown> | undefined;
  return num(rows?.opening) + num(rows?.flow) + num(rows?.invested);
}

/** Acerta o saldo de partida para que o saldo em `on` seja `targetCents`. Devolve o novo saldo. */
export async function setBalance(tx: Tx, targetCents: number, on: string): Promise<number> {
  const all = await tx.select({ id: wallets.id, kind: wallets.kind, opening: wallets.openingCents }).from(wallets);
  const wallet = all.find((w) => w.kind === 'personal') ?? all[0];
  if (!wallet) return targetCents;
  const delta = targetCents - (await balanceAsOf(tx, on));
  await tx
    .update(wallets)
    .set({ openingCents: wallet.opening + delta })
    .where(eq(wallets.id, wallet.id));
  return targetCents;
}
