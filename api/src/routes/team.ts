import { and, asc, count, eq, gt, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashInvite, INVITE_DAYS, inviteTokenSchema, newInviteToken, validInvite } from '../auth/invites.js';
import { sessions, teamInvites, teamMembers, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError, uuidSchema } from '../lib/http.js';

/** Pessoas na equipe mais convites abertos, sem contar o dono. */
const MAX_TEAM = 20;
const roleSchema = z.enum(['editor', 'viewer']);
const idParams = z.object({ id: uuidSchema });

/** Pública: quem recebeu o link vê quem convidou antes de criar o login. */
export async function inviteInfoRoutes(app: FastifyInstance) {
  const limited = { config: { rateLimit: { max: app.config.RATE_LIMIT_AUTH_MAX, timeWindow: '1 minute' } } };
  app.post('/api/auth/invite', limited, async (req) => {
    const { token } = z.object({ token: inviteTokenSchema }).parse(req.body);
    const [invite] = await app.database.db
      .select({ role: teamInvites.role, invitedBy: users.displayName })
      .from(teamInvites)
      .innerJoin(users, eq(users.id, teamInvites.ownerId))
      .where(validInvite(token))
      .limit(1);
    if (!invite) throw new HttpError(404, 'invite_invalid');
    return invite;
  });
}

/** Gestão da equipe. Só o dono chega aqui (`requireOwner`), então req.userId é o dono. */
export async function teamRoutes(app: FastifyInstance) {
  const { database } = app;
  const { db } = database;

  app.get('/api/team', async (req) => {
    const members = await db
      .select({
        id: users.id,
        displayName: users.displayName,
        email: users.email,
        role: teamMembers.role,
        lastSeenAt: sql<string | null>`(select max(${sessions.lastSeenAt}) from ${sessions} where ${sessions.userId} = ${users.id})`,
      })
      .from(teamMembers)
      .innerJoin(users, eq(users.id, teamMembers.memberId))
      .where(eq(teamMembers.ownerId, req.userId))
      .orderBy(asc(teamMembers.createdAt));
    const invites = await db
      .select({ id: teamInvites.id, label: teamInvites.label, role: teamInvites.role, expiresAt: teamInvites.expiresAt })
      .from(teamInvites)
      .where(and(eq(teamInvites.ownerId, req.userId), gt(teamInvites.expiresAt, new Date())))
      .orderBy(asc(teamInvites.createdAt));
    return { members, invites };
  });

  // O código só aparece nesta resposta. O app monta o link com ele depois do "#", que não vai para o servidor nem para os logs.
  app.post('/api/team/invites', async (req, reply) => {
    const body = z.object({ label: z.string().trim().min(1).max(80), role: roleSchema }).parse(req.body);
    const token = newInviteToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000);
    const id = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`team:${req.userId}`}, 0))`);
      await tx.delete(teamInvites).where(and(eq(teamInvites.ownerId, req.userId), lt(teamInvites.expiresAt, new Date())));
      const [m] = await tx.select({ n: count() }).from(teamMembers).where(eq(teamMembers.ownerId, req.userId));
      const [i] = await tx.select({ n: count() }).from(teamInvites).where(eq(teamInvites.ownerId, req.userId));
      if ((m?.n ?? 0) + (i?.n ?? 0) >= MAX_TEAM) throw new HttpError(409, 'team_full');
      const [row] = await tx.insert(teamInvites).values({ ownerId: req.userId, tokenHash: hashInvite(token), label: body.label, role: body.role, expiresAt }).returning({ id: teamInvites.id });
      return row!.id;
    });
    await audit(database, { userId: req.userId, action: 'team.invite_created', entity: 'team_invite', entityId: id, ip: req.ip, meta: { role: body.role } }, req.log);
    return reply.code(201).send({ id, token, expiresAt });
  });

  app.delete('/api/team/invites/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const [row] = await db.delete(teamInvites).where(and(eq(teamInvites.id, id), eq(teamInvites.ownerId, req.userId))).returning({ id: teamInvites.id });
    if (!row) throw new HttpError(404, 'not_found');
    await audit(database, { userId: req.userId, action: 'team.invite_canceled', entity: 'team_invite', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  app.patch('/api/team/members/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const { role } = z.object({ role: roleSchema }).parse(req.body);
    const [row] = await db.update(teamMembers).set({ role }).where(and(eq(teamMembers.memberId, id), eq(teamMembers.ownerId, req.userId))).returning({ id: teamMembers.memberId });
    if (!row) throw new HttpError(404, 'not_found');
    await audit(database, { userId: req.userId, action: 'team.role_changed', entity: 'user', entityId: id, ip: req.ip, meta: { role } }, req.log);
    return { ok: true };
  });

  // Tirar da equipe apaga o login da pessoa (e as sessões abertas). Tudo que ela lançou continua, porque é do dono.
  app.delete('/api/team/members/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const removed = await db.transaction(async (tx) => {
      const [m] = await tx.delete(teamMembers).where(and(eq(teamMembers.memberId, id), eq(teamMembers.ownerId, req.userId))).returning({ id: teamMembers.memberId });
      if (m) await tx.delete(users).where(eq(users.id, m.id));
      return Boolean(m);
    });
    if (!removed) throw new HttpError(404, 'not_found');
    await audit(database, { userId: req.userId, action: 'team.member_removed', entity: 'user', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });
}
