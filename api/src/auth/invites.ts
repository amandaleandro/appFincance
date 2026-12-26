import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { teamInvites, users } from '../db/schema.js';
import { HttpError } from '../lib/http.js';

export const INVITE_DAYS = 7;

export const inviteTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const newInviteToken = () => randomBytes(32).toString('base64url');
export const hashInvite = (token: string) => createHash('sha256').update(token).digest('hex');

export const validInvite = (token: string) => and(eq(teamInvites.tokenHash, hashInvite(token)), gt(teamInvites.expiresAt, new Date()));

/** Uso único: o convite é apagado na mesma transação que cria o login. */
export async function takeInvite(tx: Tx, token: string) {
  const [invite] = await tx.delete(teamInvites).where(validInvite(token)).returning();
  if (!invite) throw new HttpError(404, 'invite_invalid');
  // A trava faz um bloqueio simultâneo esperar o cadastro terminar.
  // Lançar aqui desfaz tudo: o convite continua valendo para quando a conta for liberada.
  const [owner] = await tx.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, invite.ownerId)).limit(1).for('share');
  if (!owner || owner.blockedAt) throw new HttpError(403, 'account_blocked');
  return invite;
}
