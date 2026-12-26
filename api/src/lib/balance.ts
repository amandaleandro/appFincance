import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client.js';
import { wallets } from '../db/schema.js';

const num = (v: unknown) => Number(v ?? 0);

/** Conta padrão: a pessoal mais antiga (é onde vão as aplicações e os lançamentos sem conta escolhida). */
export async function defaultWalletId(tx: Tx): Promise<string | undefined> {
  const all = await tx.select({ id: wallets.id, kind: wallets.kind }).from(wallets).where(and(isNull(wallets.cardClosingDay), eq(wallets.isBenefit, false))).orderBy(asc(wallets.createdAt), asc(wallets.id));
  return (all.find((w) => w.kind === 'personal') ?? all[0])?.id;
}

/**
 * Saldo de cada conta até `on`: saldo de partida + entradas − saídas ± transferências.
 * Aplicações e resgates saem/entram na conta em que foram feitos (sem conta informada, na padrão).
 */
export async function accountBalances(tx: Tx, on: string): Promise<Map<string, number>> {
  const def = await defaultWalletId(tx);
  const rows = (
    await tx.execute(sql`
      select w.id,
        w.opening_cents
        + coalesce((select sum(case when t.kind = 'income' then t.amount_cents else -t.amount_cents end)
                      from transactions t where t.wallet_id = w.id and t.occurred_on <= ${on}::date), 0)
        + coalesce((select sum(x.amount_cents) from transfers x where x.to_wallet_id = w.id and x.occurred_on <= ${on}::date), 0)
        - coalesce((select sum(x.amount_cents) from transfers x where x.from_wallet_id = w.id and x.occurred_on <= ${on}::date), 0)
        + coalesce((select sum(case when m.kind = 'deposit' then -m.amount_cents else m.amount_cents end)
                      from investment_movements m
                     where m.moved_on <= ${on}::date and coalesce(m.wallet_id, ${def ?? null}::uuid) = w.id), 0) as balance
      from wallets w`)
  ).rows as { id: string; balance: unknown }[];
  return new Map(rows.map((r) => [r.id, num(r.balance)]));
}

/** Saldo de uma conta, ou o total de todas quando `walletId` não é dado. */
export async function balanceAsOf(tx: Tx, on: string, walletId?: string): Promise<number> {
  const map = await accountBalances(tx, on);
  if (walletId) return map.get(walletId) ?? 0;
  // o cartão é dívida e o vale só serve para comida: ficam fora do total
  const cards = new Set((await tx.select({ id: wallets.id }).from(wallets).where(sql`${wallets.cardClosingDay} is not null or ${wallets.isBenefit}`)).map((w) => w.id));
  return [...map].filter(([id]) => !cards.has(id)).reduce((a, [, v]) => a + v, 0);
}

/** Acerta o saldo de partida da conta para que o saldo dela em `on` seja `targetCents`. */
export async function setBalance(tx: Tx, targetCents: number, on: string, walletId?: string): Promise<number> {
  const id = walletId ?? (await defaultWalletId(tx));
  if (!id) return targetCents;
  // segura a conta: dois acertos ao mesmo tempo somariam a diferença duas vezes
  const [wallet] = await tx.select({ opening: wallets.openingCents }).from(wallets).where(eq(wallets.id, id)).limit(1).for('update');
  if (!wallet) return targetCents;
  // sem conta escolhida, vale o total de todas as contas (o ajuste cai na conta padrão)
  const delta = targetCents - (await balanceAsOf(tx, on, walletId));
  await tx.update(wallets).set({ openingCents: wallet.opening + delta }).where(eq(wallets.id, id));
  return targetCents;
}
