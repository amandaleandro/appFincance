import { randomUUID } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { count } from 'drizzle-orm';
import { passkeyCredentials, sessions, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/http.js';
import { dummyHash, hashPassword, MAX_LENGTH, passwordProblem, verifyPassword } from '../lib/password.js';
import { makeAuthHook } from './routes.js';
import { seedNewUser } from './seed.js';
import { cookieName, createSession, setSessionCookie } from './session.js';

const REGISTRATION_LOCK = 727001;
const FRESH_MS = 15 * 60 * 1000;
const MAX_FAILS = 5;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'e-mail inválido');
const passwordSchema = z.string().min(1).max(MAX_LENGTH + 50);

/**
 * Tentativas erradas por e-mail (existindo ou não, para a resposta ser a mesma). Depois de 5 erros a
 * conta espera 5 min, e dobra a cada novo erro, até 1 hora. Vale só nesta instância e zera ao reiniciar.
 */
class AttemptGuard {
  private map = new Map<string, { fails: number; until: number }>();
  locked(key: string): boolean {
    const e = this.map.get(key);
    return !!e && e.until > Date.now();
  }
  fail(key: string) {
    if (this.map.size > 10_000) this.map.delete(this.map.keys().next().value as string);
    const fails = (this.map.get(key)?.fails ?? 0) + 1;
    const wait = fails >= MAX_FAILS ? Math.min(5 * 2 ** (fails - MAX_FAILS), 60) * 60_000 : 0;
    this.map.set(key, { fails, until: Date.now() + wait });
  }
  ok(key: string) {
    this.map.delete(key);
  }
}

export async function passwordRoutes(app: FastifyInstance) {
  const { config, database } = app;
  const { db } = database;
  const auth = makeAuthHook(app);
  const limited = { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_MAX, timeWindow: '1 minute' } } };
  const guard = new AttemptGuard();

  const publicUser = (u: { id: string; email: string; displayName: string }) => ({ id: u.id, email: u.email, displayName: u.displayName });

  async function startSession(req: FastifyRequest, reply: Parameters<typeof setSessionCookie>[0], userId: string) {
    const { token, expiresAt } = await createSession(db, config, userId, req.headers['user-agent']);
    setSessionCookie(reply, config, token, expiresAt);
  }

  function checkPolicy(password: string, email: string) {
    const problem = passwordProblem(password, email);
    if (problem) throw new HttpError(400, `password_${problem}`);
  }

  // ---------------------------------------------------------------- cadastro com senha
  app.post('/api/auth/password/register', limited, async (req, reply) => {
    const body = z.object({ email: emailSchema, displayName: z.string().trim().min(1).max(80), password: passwordSchema }).parse(req.body);
    checkPolicy(body.password, body.email);
    const hash = await hashPassword(body.password);
    const userId = randomUUID();
    await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
      if (!config.ALLOW_REGISTRATION) {
        const [row] = await tx.select({ n: count() }).from(users);
        if ((row?.n ?? 0) > 0) throw new HttpError(403, 'registration_closed');
      }
      const [taken] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
      if (taken) throw new HttpError(409, 'email_in_use');
      await tx.insert(users).values({ id: userId, email: body.email, displayName: body.displayName, passwordHash: hash });
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      await seedNewUser(tx, userId);
    });
    await startSession(req, reply, userId);
    await audit(database, { userId, action: 'auth.register_password', ip: req.ip }, req.log);
    return reply.code(201).send({ user: { id: userId, email: body.email, displayName: body.displayName } });
  });

  // ---------------------------------------------------------------- entrar com senha
  app.post('/api/auth/password/login', limited, async (req, reply) => {
    const body = z.object({ email: emailSchema, password: passwordSchema }).parse(req.body);
    if (guard.locked(body.email)) throw new HttpError(429, 'too_many_attempts');
    const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    // sempre gasta o mesmo tempo, exista a conta ou tenha ela senha ou não
    const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyHash()));
    if (!user || !user.passwordHash || !ok) {
      guard.fail(body.email);
      await audit(database, { userId: user?.id, action: 'auth.password_failed', ip: req.ip }, req.log);
      throw new HttpError(401, 'invalid_credentials');
    }
    guard.ok(body.email);
    await startSession(req, reply, user.id);
    await audit(database, { userId: user.id, action: 'auth.password_login', ip: req.ip }, req.log);
    return { user: publicUser(user) };
  });

  // ---------------------------------------------------------------- criar / trocar / remover
  async function currentUser(userId: string) {
    const [u] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u) throw new HttpError(401, 'unauthorized');
    return u;
  }

  async function revokeOtherSessions(req: FastifyRequest) {
    const token = req.cookies[cookieName(config)];
    const { createHash } = await import('node:crypto');
    const mine = token ? createHash('sha256').update(token).digest('hex') : '';
    await db.delete(sessions).where(and(eq(sessions.userId, req.userId), ne(sessions.tokenHash, mine)));
  }

  app.post('/api/auth/password', { preHandler: auth, ...limited }, async (req) => {
    const body = z.object({ password: passwordSchema, current: passwordSchema.optional() }).parse(req.body);
    const user = await currentUser(req.userId);
    checkPolicy(body.password, user.email);
    if (user.passwordHash) {
      const key = `user:${user.id}`;
      if (guard.locked(key)) throw new HttpError(429, 'too_many_attempts');
      if (!body.current || !(await verifyPassword(body.current, user.passwordHash))) {
        guard.fail(key);
        throw new HttpError(401, 'invalid_credentials');
      }
      guard.ok(key);
    } else {
      // primeira senha de uma conta só com passkey: exige uma entrada recente, para uma sessão roubada
      // não criar uma porta de entrada permanente
      const token = req.cookies[cookieName(config)];
      const { createHash } = await import('node:crypto');
      const [s] = token
        ? await db.select({ at: sessions.createdAt }).from(sessions).where(eq(sessions.tokenHash, createHash('sha256').update(token).digest('hex'))).limit(1)
        : [];
      if (!s || Date.now() - s.at.getTime() > FRESH_MS) throw new HttpError(403, 'reauth_required');
    }
    await db.update(users).set({ passwordHash: await hashPassword(body.password) }).where(eq(users.id, user.id));
    await revokeOtherSessions(req);
    await audit(database, { userId: user.id, action: user.passwordHash ? 'auth.password_changed' : 'auth.password_created', ip: req.ip }, req.log);
    return { ok: true };
  });

  app.delete('/api/auth/password', { preHandler: auth, ...limited }, async (req) => {
    const body = z.object({ current: passwordSchema }).parse(req.body);
    const user = await currentUser(req.userId);
    if (!user.passwordHash) throw new HttpError(409, 'no_password');
    const key = `user:${user.id}`;
    if (guard.locked(key)) throw new HttpError(429, 'too_many_attempts');
    if (!(await verifyPassword(body.current, user.passwordHash))) {
      guard.fail(key);
      throw new HttpError(401, 'invalid_credentials');
    }
    guard.ok(key);
    const [{ n } = { n: 0 }] = await db.select({ n: count() }).from(passkeyCredentials).where(eq(passkeyCredentials.userId, user.id));
    if (n === 0) throw new HttpError(409, 'no_passkey');
    await db.update(users).set({ passwordHash: null }).where(eq(users.id, user.id));
    await revokeOtherSessions(req);
    await audit(database, { userId: user.id, action: 'auth.password_removed', ip: req.ip }, req.log);
    return { ok: true };
  });

  // Sair de todos os outros aparelhos.
  app.post('/api/auth/sessions/revoke-others', { preHandler: auth }, async (req) => {
    await revokeOtherSessions(req);
    await audit(database, { userId: req.userId, action: 'auth.sessions_revoked', ip: req.ip }, req.log);
    return { ok: true };
  });
}
