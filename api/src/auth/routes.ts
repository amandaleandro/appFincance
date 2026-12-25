import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, gt, lt, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { z } from 'zod';
import { passkeyCredentials, recoveryCodes, sessions, users, wallets, webauthnChallenges } from '../db/schema.js';
import type { Db } from '../db/client.js';
import { audit } from '../lib/audit.js';
import { HttpError, uuidSchema } from '../lib/http.js';
import { CODE_COUNT, generateCode, hashCode, isWellFormed } from './recovery.js';
import { seedNewUser } from './seed.js';
import {
  clearSessionCookie,
  cookieName,
  createSession,
  destroySession,
  findSession,
  setSessionCookie,
} from './session.js';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const REGISTRATION_LOCK = 727001;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, 'e-mail inválido');

const registerOptionsBody = z.object({
  email: emailSchema,
  displayName: z.string().trim().min(1).max(80),
});

// A biblioteca valida o resto do formato; aqui só garantimos o mínimo para rotear.
const webauthnResponse = z.looseObject({
  id: z.string().min(1).max(1024),
  type: z.literal('public-key'),
});
const verifyBody = z.object({ challengeId: uuidSchema, response: webauthnResponse });
const addVerifyBody = verifyBody.extend({ label: z.string().trim().min(1).max(60).optional() });
const credentialIdParams = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/) });

/** Hook de autenticação das rotas privadas. */
export function makeAuthHook(app: FastifyInstance) {
  return async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
    const token = req.cookies[cookieName(app.config)];
    if (!token) return reply.code(401).send({ error: 'unauthorized' });
    const found = await findSession(app.database.db, app.config, token);
    if (!found) {
      clearSessionCookie(reply, app.config);
      return reply.code(401).send({ error: 'unauthorized' });
    }
    req.userId = found.userId;
    req.actorId = found.userId;
    req.ownerId = found.ownerId;
    req.role = found.role;
  };
}

/**
 * Rotas de dados: daqui em diante `req.userId` é o dono dos dados, e não quem entrou.
 * Usar sempre depois do hook de autenticação. Quem só pode ver não passa de GET.
 */
export async function useOwnerData(req: FastifyRequest, reply: FastifyReply) {
  if (req.role === 'viewer' && req.method !== 'GET' && req.method !== 'HEAD') return reply.code(403).send({ error: 'read_only' });
  req.userId = req.ownerId;
}

/** Só o dono da conta: gerir a equipe e ligar aparelhos e serviços que recebem os dados por fora do login. */
export async function requireOwner(req: FastifyRequest, reply: FastifyReply) {
  if (req.role !== 'owner') return reply.code(403).send({ error: 'owner_only' });
}

export async function authRoutes(app: FastifyInstance) {
  const { config, database } = app;
  const { db } = database;
  const auth = makeAuthHook(app);
  const limited = { config: { rateLimit: { max: config.RATE_LIMIT_AUTH_MAX, timeWindow: '1 minute' } } };

  async function registrationAllowed(conn: Pick<Db, 'select'>): Promise<boolean> {
    if (config.ALLOW_REGISTRATION) return true;
    const [row] = await conn.select({ n: count() }).from(users);
    return (row?.n ?? 0) === 0;
  }

  async function emailTaken(conn: Pick<Db, 'select'>, email: string): Promise<boolean> {
    const [row] = await conn
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
    return Boolean(row);
  }

  async function cleanup() {
    const now = new Date();
    await db.delete(webauthnChallenges).where(lt(webauthnChallenges.expiresAt, now));
    await db.delete(sessions).where(lt(sessions.expiresAt, now));
  }

  async function saveChallenge(values: Omit<typeof webauthnChallenges.$inferInsert, 'expiresAt'>): Promise<string> {
    const [row] = await db
      .insert(webauthnChallenges)
      .values({ ...values, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) })
      .returning({ id: webauthnChallenges.id });
    if (!row) throw new Error('falha ao salvar challenge');
    return row.id;
  }

  /** Challenge de uso único: é apagado ao ser lido. */
  async function takeChallenge(id: string, kind: 'register' | 'login' | 'add') {
    const [row] = await db
      .delete(webauthnChallenges)
      .where(
        and(eq(webauthnChallenges.id, id), eq(webauthnChallenges.kind, kind), gt(webauthnChallenges.expiresAt, new Date())),
      )
      .returning();
    if (!row) throw new HttpError(400, 'challenge_expired');
    return row;
  }

  async function startSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
    const { token, expiresAt } = await createSession(db, config, userId, req.headers['user-agent']);
    setSessionCookie(reply, config, token, expiresAt);
  }

  // ------------------------------------------------------------ cadastro (1º passkey)

  app.post('/api/auth/register/options', limited, async (req) => {
    const body = registerOptionsBody.parse(req.body);
    await cleanup();
    if (!(await registrationAllowed(db))) throw new HttpError(403, 'registration_closed');
    if (await emailTaken(db, body.email)) throw new HttpError(409, 'email_in_use');

    const userId = randomUUID();
    const options = await generateRegistrationOptions({
      rpName: config.RP_NAME,
      rpID: config.RP_ID,
      userName: body.email,
      userDisplayName: body.displayName,
      userID: new TextEncoder().encode(userId),
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const challengeId = await saveChallenge({
      kind: 'register',
      challenge: options.challenge,
      userId,
      email: body.email,
      displayName: body.displayName,
    });
    return { challengeId, options };
  });

  app.post('/api/auth/register/verify', limited, async (req, reply) => {
    const body = verifyBody.parse(req.body);
    const ch = await takeChallenge(body.challengeId, 'register');
    if (!ch.userId || !ch.email || !ch.displayName) throw new HttpError(400, 'challenge_expired');
    const { userId, email, displayName } = ch;

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: config.ORIGIN,
        expectedRPID: config.RP_ID,
        requireUserVerification: true,
      });
    } catch {
      throw new HttpError(400, 'verification_failed');
    }
    if (!verification.verified) throw new HttpError(400, 'verification_failed');
    const { credential } = verification.registrationInfo;

    await db.transaction(async (tx) => {
      // Serializa cadastros: evita dois "primeiros usuários" ao mesmo tempo.
      await tx.execute(sql`select pg_advisory_xact_lock(${REGISTRATION_LOCK})`);
      if (!(await registrationAllowed(tx))) throw new HttpError(403, 'registration_closed');
      if (await emailTaken(tx, email)) throw new HttpError(409, 'email_in_use');
      await tx.insert(users).values({ id: userId, email, displayName });
      await tx.insert(passkeyCredentials).values({
        id: credential.id,
        userId,
        publicKey: Buffer.from(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        label: 'Passkey principal',
      });
      await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
      await seedNewUser(tx, userId, config.APP_PROFILE);
    });

    await startSession(req, reply, userId);
    await audit(database, { userId, action: 'auth.register', ip: req.ip }, req.log);
    return reply.code(201).send({ user: { id: userId, email, displayName } });
  });

  // ------------------------------------------------------------ login (passkey descobrível)

  app.post('/api/auth/login/options', limited, async () => {
    await cleanup();
    const options = await generateAuthenticationOptions({ rpID: config.RP_ID, userVerification: 'required' });
    const challengeId = await saveChallenge({ kind: 'login', challenge: options.challenge });
    return { challengeId, options };
  });

  app.post('/api/auth/login/verify', limited, async (req, reply) => {
    const body = verifyBody.parse(req.body);
    const ch = await takeChallenge(body.challengeId, 'login');
    const [cred] = await db.select().from(passkeyCredentials).where(eq(passkeyCredentials.id, body.response.id)).limit(1);
    if (!cred) {
      await audit(database, { action: 'auth.login_failed', ip: req.ip, meta: { reason: 'unknown_credential' } }, req.log);
      throw new HttpError(401, 'invalid_credentials');
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.response as unknown as AuthenticationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: config.ORIGIN,
        expectedRPID: config.RP_ID,
        credential: {
          id: cred.id,
          publicKey: new Uint8Array(cred.publicKey),
          counter: cred.counter,
          transports: cred.transports as never,
        },
        requireUserVerification: true,
      });
    } catch {
      await audit(database, { userId: cred.userId, action: 'auth.login_failed', ip: req.ip }, req.log);
      throw new HttpError(401, 'invalid_credentials');
    }
    if (!verification.verified) throw new HttpError(401, 'invalid_credentials');

    await db
      .update(passkeyCredentials)
      .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() })
      .where(eq(passkeyCredentials.id, cred.id));

    const [user] = await db.select().from(users).where(eq(users.id, cred.userId)).limit(1);
    if (!user) throw new HttpError(401, 'invalid_credentials');
    await startSession(req, reply, user.id);
    await audit(database, { userId: user.id, action: 'auth.login', ip: req.ip }, req.log);
    return { user: { id: user.id, email: user.email, displayName: user.displayName } };
  });

  // ------------------------------------------------------------ sessão

  app.post('/api/auth/logout', async (req, reply) => {
    const token = req.cookies[cookieName(config)];
    if (token) await destroySession(db, token);
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  app.get('/api/me', { preHandler: auth }, async (req) => {
    const [user] = await db.select().from(users).where(eq(users.id, req.userId)).limit(1);
    if (!user) throw new HttpError(401, 'unauthorized');
    const userWallets = await database.withUser(req.ownerId, (tx) =>
      tx.select({ id: wallets.id, kind: wallets.kind, name: wallets.name }).from(wallets).orderBy(asc(wallets.kind)),
    );
    return { user: { id: user.id, email: user.email, displayName: user.displayName }, hasPassword: !!user.passwordHash, isAdmin: user.isAdmin, role: req.role, wallets: userWallets };
  });

  // Como a pessoa quer ser chamada. O e-mail não muda aqui (é o identificador de entrada).
  app.patch('/api/me', { preHandler: auth }, async (req) => {
    const body = z.object({ displayName: z.string().trim().min(1).max(80) }).parse(req.body);
    const [user] = await db.update(users).set({ displayName: body.displayName }).where(eq(users.id, req.userId)).returning();
    if (!user) throw new HttpError(401, 'unauthorized');
    await audit(database, { userId: user.id, action: 'auth.profile_updated', ip: req.ip }, req.log);
    return { user: { id: user.id, email: user.email, displayName: user.displayName } };
  });

  // ------------------------------------------------------------ gerenciar passkeys (outros aparelhos)

  app.get('/api/auth/credentials', { preHandler: auth }, async (req) => {
    const rows = await db
      .select({
        id: passkeyCredentials.id,
        label: passkeyCredentials.label,
        createdAt: passkeyCredentials.createdAt,
        lastUsedAt: passkeyCredentials.lastUsedAt,
      })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, req.userId))
      .orderBy(asc(passkeyCredentials.createdAt));
    return { items: rows };
  });

  app.post('/api/auth/credentials/options', { preHandler: auth, ...limited }, async (req) => {
    const [user] = await db.select().from(users).where(eq(users.id, req.userId)).limit(1);
    if (!user) throw new HttpError(401, 'unauthorized');
    const existing = await db
      .select({ id: passkeyCredentials.id, transports: passkeyCredentials.transports })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, user.id));
    const options = await generateRegistrationOptions({
      rpName: config.RP_NAME,
      rpID: config.RP_ID,
      userName: user.email,
      userDisplayName: user.displayName,
      userID: new TextEncoder().encode(user.id),
      attestationType: 'none',
      excludeCredentials: existing.map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    });
    const challengeId = await saveChallenge({ kind: 'add', challenge: options.challenge, userId: user.id });
    return { challengeId, options };
  });

  app.post('/api/auth/credentials/verify', { preHandler: auth, ...limited }, async (req, reply) => {
    const body = addVerifyBody.parse(req.body);
    const ch = await takeChallenge(body.challengeId, 'add');
    if (ch.userId !== req.userId) throw new HttpError(400, 'challenge_expired');
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.response as unknown as RegistrationResponseJSON,
        expectedChallenge: ch.challenge,
        expectedOrigin: config.ORIGIN,
        expectedRPID: config.RP_ID,
        requireUserVerification: true,
      });
    } catch {
      throw new HttpError(400, 'verification_failed');
    }
    if (!verification.verified) throw new HttpError(400, 'verification_failed');
    const { credential } = verification.registrationInfo;
    await db.insert(passkeyCredentials).values({
      id: credential.id,
      userId: req.userId,
      publicKey: Buffer.from(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports ?? [],
      label: body.label ?? 'Novo aparelho',
    });
    await audit(database, { userId: req.userId, action: 'auth.passkey_added', ip: req.ip }, req.log);
    return reply.code(201).send({ id: credential.id });
  });

  app.delete('/api/auth/credentials/:id', { preHandler: auth }, async (req, reply) => {
    const { id } = credentialIdParams.parse(req.params);
    const mine = await db
      .select({ id: passkeyCredentials.id })
      .from(passkeyCredentials)
      .where(eq(passkeyCredentials.userId, req.userId));
    if (!mine.some((c) => c.id === id)) throw new HttpError(404, 'not_found');
    if (mine.length <= 1) throw new HttpError(409, 'last_passkey'); // evita ficar sem acesso
    await db.delete(passkeyCredentials).where(and(eq(passkeyCredentials.id, id), eq(passkeyCredentials.userId, req.userId)));
    await audit(database, { userId: req.userId, action: 'auth.passkey_removed', ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  // ------------------------------------------------------------ códigos de recuperação

  app.get('/api/auth/recovery-codes', { preHandler: auth }, async (req) => {
    const [row] = await db
      .select({ n: count() })
      .from(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, req.userId), sql`${recoveryCodes.usedAt} is null`));
    return { remaining: row?.n ?? 0 };
  });

  // Gera um conjunto novo e invalida o anterior. Os códigos aparecem só nesta resposta.
  app.post('/api/auth/recovery-codes', { preHandler: auth, ...limited }, async (req) => {
    const codes = Array.from({ length: CODE_COUNT }, generateCode);
    await db.transaction(async (tx) => {
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, req.userId));
      await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId: req.userId, codeHash: hashCode(c) })));
    });
    await audit(database, { userId: req.userId, action: 'auth.recovery_codes_generated', ip: req.ip }, req.log);
    return { codes };
  });

  // Entrada de emergência: e-mail + um código. Cada código vale uma vez.
  // Falha sempre com a mesma resposta, exista ou não o e-mail.
  app.post('/api/auth/recovery/login', limited, async (req, reply) => {
    const body = z.object({ email: emailSchema, code: z.string().min(1).max(64) }).parse(req.body);
    const [user] = await db.select().from(users).where(sql`lower(${users.email}) = ${body.email}`).limit(1);
    const hash = hashCode(body.code);
    const [used] =
      user && isWellFormed(body.code)
        ? await db
            .update(recoveryCodes)
            .set({ usedAt: new Date() })
            .where(and(eq(recoveryCodes.userId, user.id), eq(recoveryCodes.codeHash, hash), sql`${recoveryCodes.usedAt} is null`))
            .returning({ id: recoveryCodes.id })
        : [];
    if (!user || !used) {
      await audit(database, { userId: user?.id, action: 'auth.recovery_failed', ip: req.ip }, req.log);
      throw new HttpError(401, 'invalid_credentials');
    }
    await startSession(req, reply, user.id);
    await audit(database, { userId: user.id, action: 'auth.recovery_login', ip: req.ip }, req.log);
    return { user: { id: user.id, email: user.email, displayName: user.displayName } };
  });
}
