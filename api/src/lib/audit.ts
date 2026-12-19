import type { FastifyBaseLogger } from 'fastify';
import type { Database } from '../db/client.js';
import { auditLog } from '../db/schema.js';

export interface AuditEntry {
  userId?: string | null;
  action: string;
  entity?: string;
  entityId?: string;
  ip?: string;
  meta?: Record<string, unknown>;
}

/** Grava no log de auditoria (append-only). Nunca coloque segredos ou tokens em `meta`. */
export async function audit(database: Database, entry: AuditEntry, log?: FastifyBaseLogger): Promise<void> {
  try {
    await database.db.insert(auditLog).values({
      userId: entry.userId ?? null,
      action: entry.action,
      entity: entry.entity ?? null,
      entityId: entry.entityId ?? null,
      ip: entry.ip ?? null,
      meta: entry.meta ?? {},
    });
  } catch (err) {
    log?.error({ err }, 'falha ao gravar auditoria');
  }
}
