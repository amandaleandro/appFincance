import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');

/**
 * Aplica as migrações com o usuário DONO do banco (nunca com `app_runtime`).
 * Se `runtimePassword` vier, define a senha do papel `app_runtime`.
 */
export async function runMigrations(ownerUrl: string, runtimePassword?: string): Promise<string[]> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  const applied: string[] = [];
  try {
    await client.query(
      'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())',
    );
    const done = new Set(
      (await client.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name),
    );
    const files = (await readdir(migrationsDir)).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const body = await readFile(path.join(migrationsDir, file), 'utf8');
      await client.query('begin');
      try {
        await client.query(body);
        await client.query('insert into schema_migrations (name) values ($1)', [file]);
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw new Error(`Falha na migração ${file}: ${(err as Error).message}`);
      }
      applied.push(file);
    }
    if (runtimePassword) {
      await client.query(`alter role app_runtime password ${client.escapeLiteral(runtimePassword)}`);
    }
  } finally {
    await client.end();
  }
  return applied;
}

// Execução direta: `npm run migrate`
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ownerUrl = process.env.MIGRATION_DATABASE_URL;
  if (!ownerUrl) {
    console.error('Defina MIGRATION_DATABASE_URL (usuário dono do banco).');
    process.exit(1);
  }
  runMigrations(ownerUrl, process.env.APP_RUNTIME_PASSWORD)
    .then((applied) => {
      console.log(applied.length ? `Aplicadas: ${applied.join(', ')}` : 'Nada a aplicar.');
    })
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
