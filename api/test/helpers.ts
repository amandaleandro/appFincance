import pg from 'pg';
import { buildApp } from '../src/app.js';
import { cookieName, createSession } from '../src/auth/session.js';
import { seedNewUser } from '../src/auth/seed.js';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { users } from '../src/db/schema.js';

// Os testes precisam de um Postgres. Padrão: o cluster local da porta 54329 (veja README).
export const OWNER_URL = process.env.TEST_OWNER_URL ?? 'postgres://postgres@127.0.0.1:54329/appfin_test';
const RUNTIME_PASSWORD = 'test_runtime_pw';
const RUNTIME_URL =
  process.env.TEST_RUNTIME_URL ?? `postgres://app_runtime:${RUNTIME_PASSWORD}@127.0.0.1:54329/appfin_test`;

export const ORIGIN = 'http://localhost:3000';

export async function setup(overrides: Record<string, string> = {}, pushSender?: Parameters<typeof buildApp>[0]['pushSender'], telegramSender?: Parameters<typeof buildApp>[0]['telegramSender']) {
  await runMigrations(OWNER_URL, RUNTIME_PASSWORD);
  const owner = new pg.Pool({ connectionString: OWNER_URL });
  await owner.query('truncate users cascade');
  await owner.query('truncate webauthn_challenges, audit_log, login_attempts');

  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: RUNTIME_URL,
    ORIGIN,
    RATE_LIMIT_MAX: '100000',
    RATE_LIMIT_AUTH_MAX: '100000',
    ...overrides,
  });
  const database = createDb(RUNTIME_URL);
  const app = await buildApp({ config, database, pushSender, telegramSender });
  await app.ready();

  /** Cria um usuário com carteiras e sessão, sem passar pelo WebAuthn (que exige um autenticador). */
  async function newUser(email: string) {
    const [user] = await database.db.insert(users).values({ email, displayName: email }).returning();
    if (!user) throw new Error('usuário não criado');
    await database.withUser(user.id, (tx) => seedNewUser(tx, user.id, config.APP_PROFILE));
    const { token } = await createSession(database.db, config, user.id);
    return { id: user.id, cookie: `${cookieName(config)}=${token}` };
  }

  type Call = { cookie?: string; body?: unknown; origin?: string | null };
  async function call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, opts: Call = {}) {
    const headers: Record<string, string> = {};
    if (opts.cookie) headers.cookie = opts.cookie;
    if (method !== 'GET' && opts.origin !== null) headers.origin = opts.origin ?? ORIGIN;
    if (opts.body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.inject({
      method,
      url,
      headers,
      payload: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    let json: any = null;
    try {
      json = res.body ? JSON.parse(res.body) : null;
    } catch {
      /* corpo vazio ou não-JSON */
    }
    return { status: res.statusCode, json, headers: res.headers, body: res.body };
  }

  async function close() {
    await app.close();
    await database.pool.end();
    await owner.end();
  }

  return { app, database, config, owner, newUser, call, close };
}
