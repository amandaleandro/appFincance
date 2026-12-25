import { and, eq, gte, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { clearSessionCookie } from '../auth/session.js';
import {
  budgets,
  categories,
  charges,
  contracts,
  goalContributions,
  goals,
  installments,
  investmentMovements,
  investments,
  students,
  transactions,
  users,
  wallets,
} from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { HttpError, dateSchema } from '../lib/http.js';

const csvCell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  // evita que o Excel execute fórmula vinda de uma descrição importada
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function accountRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/export', async (req, reply) => {
    const { format, from, to } = z
      .object({ format: z.enum(['json', 'csv']).default('json'), from: dateSchema.optional(), to: dateSchema.optional() })
      .parse(req.query);
    // o arquivo completo traz o cadastro do dono: a equipe baixa só a planilha
    if (format === 'json' && req.role !== 'owner') throw new HttpError(403, 'owner_only');
    const stamp = new Date().toISOString().slice(0, 10);
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'account.export', ip: req.ip, meta: { format } }, req.log);
    reply.header('cache-control', 'no-store');

    if (format === 'csv') {
      const rows = await withUser(req.userId, (tx) =>
        tx
          .select({
            date: transactions.occurredOn,
            kind: transactions.kind,
            cents: transactions.amountCents,
            description: transactions.description,
            category: categories.name,
          })
          .from(transactions)
          .leftJoin(categories, eq(categories.id, transactions.categoryId))
          .where(and(from ? gte(transactions.occurredOn, from) : undefined, to ? lte(transactions.occurredOn, to) : undefined))
          .orderBy(transactions.occurredOn),
      );
      const lines = ['data;tipo;valor;descricao;categoria'];
      for (const r of rows) {
        const value = (r.kind === 'expense' ? '-' : '') + (r.cents / 100).toFixed(2).replace('.', ',');
        lines.push([r.date, r.kind === 'income' ? 'entrada' : 'saida', value, r.description, r.category].map(csvCell).join(';'));
      }
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="lancamentos-${from ?? 'inicio'}-a-${to ?? stamp}.csv"`);
      return '\ufeff' + lines.join('\r\n') + '\r\n';
    }

    const data = await withUser(req.userId, async (tx) => ({
      wallets: await tx.select().from(wallets),
      categories: await tx.select().from(categories),
      transactions: await tx.select().from(transactions),
      students: await tx.select().from(students),
      charges: await tx.select().from(charges),
      contracts: await tx.select().from(contracts),
      installments: await tx.select().from(installments),
      budgets: await tx.select().from(budgets),
      goals: await tx.select().from(goals),
      goalContributions: await tx.select().from(goalContributions),
      investments: await tx.select().from(investments),
      investmentMovements: await tx.select().from(investmentMovements),
    }));
    const [me] = await withUser(req.userId, (tx) =>
      tx.select({ email: users.email, displayName: users.displayName, createdAt: users.createdAt }).from(users).where(eq(users.id, req.userId)),
    );
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="meus-dados-${stamp}.json"`);
    return { exportedAt: new Date().toISOString(), account: me, ...data };
  });

}

/** Rotas da própria pessoa: não podem ficar dentro de `useOwnerData`, senão a equipe apagaria o dono. */
export async function ownLoginRoutes(app: FastifyInstance) {
  // Apaga o login e tudo que é dele (passkeys, sessões, lançamentos, metas... e os logins da equipe). Não tem volta.
  app.delete('/api/me', async (req, reply) => {
    z.object({ confirm: z.literal('APAGAR') }).parse(req.body);
    await app.database.db.delete(users).where(eq(users.id, req.userId));
    await audit(app.database, { userId: req.userId, action: 'account.deleted', ip: req.ip }, req.log);
    clearSessionCookie(reply, app.config);
    return reply.code(204).send();
  });
}
