import { eq } from 'drizzle-orm';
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

const csvCell = (v: unknown) => {
  let s = v == null ? '' : String(v);
  // evita que o Excel execute fórmula vinda de uma descrição importada
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function accountRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/export', async (req, reply) => {
    const { format } = z.object({ format: z.enum(['json', 'csv']).default('json') }).parse(req.query);
    const stamp = new Date().toISOString().slice(0, 10);
    await audit(app.database, { userId: req.userId, action: 'account.export', ip: req.ip, meta: { format } }, req.log);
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
          .orderBy(transactions.occurredOn),
      );
      const lines = ['data;tipo;valor;descricao;categoria'];
      for (const r of rows) {
        const value = (r.kind === 'expense' ? '-' : '') + (r.cents / 100).toFixed(2).replace('.', ',');
        lines.push([r.date, r.kind === 'income' ? 'entrada' : 'saida', value, r.description, r.category].map(csvCell).join(';'));
      }
      reply.header('content-type', 'text/csv; charset=utf-8');
      reply.header('content-disposition', `attachment; filename="lancamentos-${stamp}.csv"`);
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

  // Apaga a conta e tudo que é dela (passkeys, sessões, lançamentos, metas...). Não tem volta.
  app.delete('/api/me', async (req, reply) => {
    z.object({ confirm: z.literal('APAGAR') }).parse(req.body);
    await app.database.db.delete(users).where(eq(users.id, req.userId));
    await audit(app.database, { userId: req.userId, action: 'account.deleted', ip: req.ip }, req.log);
    clearSessionCookie(reply, app.config);
    return reply.code(204).send();
  });
}
