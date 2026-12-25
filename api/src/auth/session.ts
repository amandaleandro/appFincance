import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyReply } from 'fastify';
import type { Config } from '../config.js';
import type { Db } from '../db/client.js';
import { sessions, teamMembers, users, type TeamRole } from '../db/schema.js';
import { HttpError } from '../lib/http.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TOUCH_AFTER_MS = 60 * 60 * 1000;

/** Em produção usa o prefixo __Host-: exige Secure, Path=/ e proíbe Domain. */
export function cookieName(config: Config): string {
  return config.NODE_ENV === 'production' ? '__Host-session' : 'session';
}

const owners = alias(users, 'owners');

export interface SessionIdentity {
  userId: string;
  ownerId: string;
  role: 'owner' | TeamRole;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export async function createSession(
  db: Db,
  config: Config,
  userId: string,
  userAgent?: string,
): Promise<{ token: string; expiresAt: Date }> {
  return db.transaction(async (tx) => {
  // Conta bloqueada pelo administrador não abre sessão por nenhum caminho de entrada.
  const [u] = await tx.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, userId)).limit(1).for('update');
  if (!u || u.blockedAt) throw new HttpError(403, 'account_blocked');
  // Quem é da equipe também não entra enquanto a conta do dono estiver bloqueada.
  const [team] = await tx
    .select({ blockedAt: users.blockedAt })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.ownerId))
    .where(eq(teamMembers.memberId, userId))
    .limit(1);
  if (team?.blockedAt) throw new HttpError(403, 'account_blocked');
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + config.SESSION_DAYS * DAY_MS);
  await tx.insert(sessions).values({
    userId,
    tokenHash: hashToken(token),
    userAgent: userAgent?.slice(0, 200) ?? null,
    expiresAt,
  });
  return { token, expiresAt };
  });
}

/** Devolve de quem é a sessão válida e quais dados ela vê, renovando-a (janela deslizante) no máximo 1x por hora. */
export async function findSession(db: Db, config: Config, token: string): Promise<SessionIdentity | null> {
  const [found] = await db
    .select({ s: sessions, blockedAt: users.blockedAt, ownerId: teamMembers.ownerId, role: teamMembers.role, ownerBlockedAt: owners.blockedAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .leftJoin(teamMembers, eq(teamMembers.memberId, sessions.userId))
    .leftJoin(owners, eq(owners.id, teamMembers.ownerId))
    .where(and(eq(sessions.tokenHash, hashToken(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!found || found.blockedAt || found.ownerBlockedAt) return null;
  const row = found.s;
  if (Date.now() - row.lastSeenAt.getTime() > TOUCH_AFTER_MS) {
    await db
      .update(sessions)
      .set({ lastSeenAt: new Date(), expiresAt: new Date(Date.now() + config.SESSION_DAYS * DAY_MS) })
      .where(eq(sessions.id, row.id));
  }
  return { userId: row.userId, ownerId: found.ownerId ?? row.userId, role: found.role ?? 'owner' };
}

export async function destroySession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
}

export function setSessionCookie(reply: FastifyReply, config: Config, token: string, expires: Date): void {
  reply.setCookie(cookieName(config), token, {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    expires,
  });
}

export function clearSessionCookie(reply: FastifyReply, config: Config): void {
  reply.clearCookie(cookieName(config), {
    httpOnly: true,
    secure: config.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  });
}
