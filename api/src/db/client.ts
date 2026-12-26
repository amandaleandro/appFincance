import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';

export function createDb(connectionString: string) {
  const pool = new pg.Pool({ connectionString, max: 10 });
  const db = drizzle(pool);

  /**
   * Executa `fn` numa transação em que `app.user_id` vale `userId`.
   * As políticas de RLS usam esse valor; fora daqui as tabelas financeiras aparecem vazias.
   * O `true` em set_config limita o valor à transação (nada vaza entre conexões do pool).
   */
  async function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      return fn(tx);
    });
  }

  return { pool, db, withUser };
}

/** Faz esperar quem for mudar os mesmos dados ao mesmo tempo (dono e equipe). Solta no fim da transação. */
export const lockData = (tx: Tx, userId: string) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`data:${userId}`}, 0))`);

export type Database = ReturnType<typeof createDb>;
export type Db = Database['db'];
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
