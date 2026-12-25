import { and, asc, count, desc, eq, ilike, max, or, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CODE_COUNT, generateCode, hashCode } from '../auth/recovery.js';
import { passkeyCredentials, recoveryCodes, sessions, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError, uuidSchema } from '../lib/http.js';

/**
 * Administração: só operação (quem tem conta, quando entrou, bloqueio, recuperação).
 * NADA aqui lê lançamentos, valores, categorias ou qualquer dado financeiro: essas tabelas têm RLS
 * e estas rotas nunca definem o usuário dono dos dados.
 * Ser admin só muda direto no banco (veja docs/ADMIN.md); não há rota para isso.
 */
export async function adminRoutes(app: FastifyInstance) {
  const { database, config } = app;
  const { db } = database;
  const limited = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  async function adminOnly(req: FastifyRequest, reply: FastifyReply) {
    const [me] = await db.select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, req.userId)).limit(1);
    // 404 (e não 403) para quem não é admin: a área nem parece existir.
    if (!me?.isAdmin) return reply.code(404).send({ error: 'not_found' });
  }
  const opts = { preHandler: adminOnly, ...limited };

  app.get('/api/admin/overview', opts, async () => {
    const week = sql`now() - interval '7 days'`;
    const [t] = await db
      .select({
        total: count(),
        blocked: sql<number>`count(*) filter (where ${users.blockedAt} is not null)`,
        admins: sql<number>`count(*) filter (where ${users.isAdmin})`,
        newWeek: sql<number>`count(*) filter (where ${users.createdAt} > ${week})`,
        withPassword: sql<number>`count(*) filter (where ${users.passwordHash} is not null)`,
      })
      .from(users);
    const [a] = await db
      .select({ n: sql<number>`count(distinct ${sessions.userId})` })
      .from(sessions)
      .where(sql`${sessions.lastSeenAt} > ${week}`);
    const [p] = await db.select({ n: sql<number>`count(distinct ${passkeyCredentials.userId})` }).from(passkeyCredentials);
    let dbOk = true;
    try {
      await db.execute(sql`select 1`);
    } catch {
      dbOk = false;
    }
    return {
      users: { total: Number(t?.total ?? 0), blocked: Number(t?.blocked ?? 0), admins: Number(t?.admins ?? 0), newLast7Days: Number(t?.newWeek ?? 0), activeLast7Days: Number(a?.n ?? 0), withPasskey: Number(p?.n ?? 0), withPassword: Number(t?.withPassword ?? 0) },
      system: {
        database: dbOk ? 'ok' : 'fora',
        telegram: config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_WEBHOOK_SECRET ? 'ligado' : 'desligado',
        metrics: config.METRICS_TOKEN ? 'ligado' : 'desligado',
        uptimeSeconds: Math.round(process.uptime()),
        nodeVersion: process.version,
      },
    };
  });

  app.get('/api/admin/users', opts, async (req) => {
    const q = z.object({ q: z.string().trim().max(80).optional(), page: z.coerce.number().int().min(1).max(100000).default(1) }).parse(req.query);
    const needle = q.q ? `%${q.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%` : undefined;
    const rows = await db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        createdAt: users.createdAt,
        isAdmin: users.isAdmin,
        blockedAt: users.blockedAt,
        hasPassword: sql<boolean>`${users.passwordHash} is not null`,
        lastSeenAt: max(sessions.lastSeenAt),
        passkeys: sql<number>`(select count(*) from passkey_credentials c where c.user_id = ${users.id})`,
      })
      .from(users)
      .leftJoin(sessions, eq(sessions.userId, users.id))
      .where(needle ? or(ilike(users.email, needle), ilike(users.displayName, needle)) : undefined)
      .groupBy(users.id)
      .orderBy(desc(users.createdAt), asc(users.id))
      .limit(101).offset((q.page - 1) * 100);
    return { page: q.page, hasMore: rows.length > 100, items: rows.slice(0, 100).map((r) => ({ ...r, passkeys: Number(r.passkeys) })) };
  });

  /** Carrega o alvo e recusa ações sobre si mesmo ou sobre outros admins. */
  async function target(req: FastifyRequest) {
    const { id } = z.object({ id: uuidSchema }).parse(req.params);
    const [u] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    if (!u) throw new HttpError(404, 'not_found');
    if (u.id === req.userId) throw new HttpError(409, 'cannot_target_self');
    if (u.isAdmin) throw new HttpError(409, 'cannot_target_admin');
    return u;
  }

  app.post('/api/admin/users/:id/block', opts, async (req) => {
    const u = await target(req);
    await db.transaction(async (tx) => {
      await tx.update(users).set({ blockedAt: new Date() }).where(eq(users.id, u.id));
      await tx.delete(sessions).where(eq(sessions.userId, u.id));
    }); // derruba quem está dentro agora
    await audit(database, { userId: req.userId, action: 'admin.user_blocked', entity: 'user', entityId: u.id, ip: req.ip }, req.log);
    return { ok: true, message: 'Conta bloqueada. Ela foi desconectada e não consegue entrar.' };
  });

  app.post('/api/admin/users/:id/unblock', opts, async (req) => {
    const u = await target(req);
    await db.update(users).set({ blockedAt: null }).where(eq(users.id, u.id));
    await audit(database, { userId: req.userId, action: 'admin.user_unblocked', entity: 'user', entityId: u.id, ip: req.ip }, req.log);
    return { ok: true, message: 'Conta liberada. A pessoa já pode entrar.' };
  });

  /**
   * Novos códigos de recuperação (substituem os antigos). Quem tem um código entra na conta,
   * então só use depois de confirmar quem é a pessoa. Fica no log de auditoria.
   */
  app.post('/api/admin/users/:id/recovery-codes', opts, async (req) => {
    const u = await target(req);
    if (u.blockedAt) throw new HttpError(409, 'user_blocked');
    const codes = Array.from({ length: CODE_COUNT }, () => generateCode());
    await database.withUser(u.id, async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${u.id}, 0))`);
      await tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, u.id));
      await tx.insert(recoveryCodes).values(codes.map((c) => ({ userId: u.id, codeHash: hashCode(c) })));
    });
    await audit(database, { userId: req.userId, action: 'admin.recovery_codes_issued', entity: 'user', entityId: u.id, ip: req.ip }, req.log);
    return { codes, message: 'Códigos novos criados. Entregue à pessoa por um canal seguro; eles não aparecem de novo.' };
  });

  app.delete('/api/admin/users/:id', opts, async (req, reply) => {
    const u = await target(req);
    const body = z.object({ confirm: z.string() }).parse(req.body);
    if (body.confirm.trim().toLowerCase() !== u.email.toLowerCase()) throw new HttpError(422, 'confirm_mismatch');
    await db.delete(users).where(and(eq(users.id, u.id), eq(users.isAdmin, false)));
    await audit(database, { userId: req.userId, action: 'admin.user_deleted', entity: 'user', entityId: u.id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });
}

