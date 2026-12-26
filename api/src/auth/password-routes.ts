import { createHash, randomUUID } from 'node:crypto';
import { and, eq, ne, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { count } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { passkeyCredentials, sessions, teamMembers, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError } from '../lib/http.js';
import { dummyHash, hashPassword, MAX_LENGTH, passwordProblem, verifyPassword } from '../lib/password.js';
import { inviteTokenSchema, takeInvite } from './invites.js';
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
 * conta espera 5 min, e dobra a cada novo erro, até 1 hora. Fica no banco, então reiniciar o servidor
 * não zera. A chave é um hash do e-mail.
 */
class AttemptGuard {
  constructor(private db: Db) {}
  private k = (key: string) => createHash('sha256').update(key.trim().toLowerCase()).digest('hex');
  async locked(key: string): Promise<boolean> {
    const r = await this.db.execute(sql`select 1 from login_attempts where key = ${this.k(key)} and locked_until > now()`);
    return r.rows.length > 0;
  }
  async fail(key: string): Promise<void> {
    const h = this.k(key);
    await this.db.execute(sql`
      insert into login_attempts (key, fails, locked_until, updated_at) values (${h}, 1, null, now())
      on conflict (key) do update set
        fails = login_attempts.fails + 1,
        locked_until = case
          when login_attempts.fails + 1 >= ${MAX_FAILS}
            then now() + make_interval(mins => least(5 * power(2, login_attempts.fails + 1 - ${MAX_FAILS}), 60)::int)
          else null end,
        updated_at = now()`);
    // limpeza simples: registros parados há mais de um dia não servem mais
    await this.db.execute(sql`delete from login_attempts where updated_at < now() - interval '1 day' and (locked_until is null or locked_until < now())`);
  }
  async ok(key: string): Promise<void> {
    await this.db.execute(sql`delete from login_attempts where key = ${this.k(key)}`);
  }
}

export async function passwordRoutes(app: FastifyInstance) {
  const { config, database } = app;
  const { db } = database;
  const auth = makeAuthHook(app);
  const limited = { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_MAX, timeWindow: '1 minute' } } };
  const guard = new AttemptGuard(db);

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
    const body = z.object({ email: emailSchema, displayName: z.string().trim().min(1).max(80), password: passwordSchema, invite: inviteTokenSchema.optional() }).parse(req.body);
    checkPolicy(body.password, body.email);
    const hash = await hashPassword(body.password);
    const userId = randomUUID();
    const ownerId = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
      const invite = body.invite ? await takeInvite(tx, body.invite) : null;
      if (!invite && !config.ALLOW_REGISTRATION) {
        const [row] = await tx.select({ n: count() }).from(users);
        if ((row?.n ?? 0) > 0) throw new HttpError(403, 'registration_closed');
      }
      const [taken] = await tx.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
      if (taken) throw new HttpError(409, 'email_in_use');
      await tx.insert(users).values({ id: userId, email: body.email, displayName: body.displayName, passwordHash: hash });
      if (invite) {
        // da equipe: usa os dados de quem convidou, sem carteiras nem categorias próprias
        await tx.insert(teamMembers).values({ memberId: userId, ownerId: invite.ownerId, role: invite.role });
        return invite.ownerId;
      }
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      await seedNewUser(tx, userId, config.APP_PROFILE);
      return null;
    });
    await startSession(req, reply, userId);
    await audit(database, { userId, ownerId, action: body.invite ? 'team.joined' : 'auth.register_password', ip: req.ip }, req.log);
    return reply.code(201).send({ user: { id: userId, email: body.email, displayName: body.displayName } });
  });

  // ---------------------------------------------------------------- entrar com senha
  app.post('/api/auth/password/login', limited, async (req, reply) => {
    const body = z.object({ email: emailSchema, password: passwordSchema }).parse(req.body);
    if (await guard.locked(body.email)) throw new HttpError(429, 'too_many_attempts');
    const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    // sempre gasta o mesmo tempo, exista a conta ou tenha ela senha ou não
    const ok = await verifyPassword(body.password, user?.passwordHash ?? (await dummyHash()));
    if (!user || !user.passwordHash || !ok) {
      await guard.fail(body.email);
      await audit(database, { userId: user?.id, action: 'auth.password_failed', ip: req.ip }, req.log);
      throw new HttpError(401, 'invalid_credentials');
    }
    await guard.ok(body.email);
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
      if (await guard.locked(key)) throw new HttpError(429, 'too_many_attempts');
      if (!body.current || !(await verifyPassword(body.current, user.passwordHash))) {
        await guard.fail(key);
        throw new HttpError(401, 'invalid_credentials');
      }
      await guard.ok(key);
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
    if (await guard.locked(key)) throw new HttpError(429, 'too_many_attempts');
    if (!(await verifyPassword(body.current, user.passwordHash))) {
      await guard.fail(key);
      throw new HttpError(401, 'invalid_credentials');
    }
    await guard.ok(key);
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
