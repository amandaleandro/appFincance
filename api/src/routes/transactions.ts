import { and, asc, desc, eq, gte, lt } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ensureDefaultCategories } from '../auth/seed.js';
import { categories, transactions, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { monthBounds, todayIn } from '../lib/dates.js';
import { centsSchema, dateSchema, HttpError, idParams, monthSchema, omitUser, uuidSchema } from '../lib/http.js';

export async function transactionRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/wallets', async (req) => {
    const items = await withUser(req.userId, (tx) =>
      tx.select({ id: wallets.id, kind: wallets.kind, name: wallets.name }).from(wallets).orderBy(asc(wallets.kind)),
    );
    return { items };
  });

  app.get('/api/categories', async (req) => {
    const items = await withUser(req.userId, (tx) =>
      tx
        .select({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId })
        .from(categories)
        .orderBy(asc(categories.kind), asc(categories.name)),
    );
    return { items };
  });

  app.post('/api/categories', async (req, reply) => {
    const body = z
      .object({ name: z.string().trim().min(1).max(60), kind: z.enum(['income', 'expense']), parentId: uuidSchema.nullish() })
      .parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      if (body.parentId) {
        const [parent] = await tx.select().from(categories).where(eq(categories.id, body.parentId)).limit(1);
        // um nível só: o pai precisa ser uma categoria de topo do mesmo tipo
        if (!parent || parent.parentId !== null || parent.kind !== body.kind) throw new HttpError(422, 'invalid_category');
      }
      const [created] = await tx
        .insert(categories)
        .values({ userId: req.userId, name: body.name, kind: body.kind, parentId: body.parentId ?? null })
        .returning({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId });
      return created;
    });
    return reply.code(201).send(row);
  });

  // Cria o que falta da árvore padrão (subcategorias inclusive), sem mexer no que já existe.
  app.post('/api/categories/defaults', async (req) => {
    const added = await withUser(req.userId, (tx) => ensureDefaultCategories(tx, req.userId));
    return { added };
  });

  app.get('/api/transactions', async (req) => {
    const q = z.object({ month: monthSchema, walletId: uuidSchema.optional() }).parse(req.query);
    const { from, to } = monthBounds(q.month);
    const rows = await withUser(req.userId, (tx) =>
      tx
        .select()
        .from(transactions)
        .where(
          and(
            gte(transactions.occurredOn, from),
            lt(transactions.occurredOn, to),
            q.walletId ? eq(transactions.walletId, q.walletId) : undefined,
          ),
        )
        .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
        .limit(500),
    );
    return { items: rows.map(omitUser) };
  });

  app.post('/api/transactions', async (req, reply) => {
    const body = z
      .object({
        walletId: uuidSchema,
        categoryId: uuidSchema.nullish(),
        kind: z.enum(['income', 'expense']),
        amountCents: centsSchema.min(1),
        occurredOn: dateSchema.optional(),
        description: z.string().trim().max(200).default(''),
      })
      .parse(req.body);

    const created = await withUser(req.userId, async (tx) => {
      if (body.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, body.categoryId)).limit(1);
        if (!cat || cat.kind !== body.kind) throw new HttpError(422, 'invalid_category');
      }
      const [row] = await tx
        .insert(transactions)
        .values({
          userId: req.userId,
          walletId: body.walletId,
          categoryId: body.categoryId ?? null,
          kind: body.kind,
          amountCents: body.amountCents,
          occurredOn: body.occurredOn ?? todayIn(app.config.TIMEZONE),
          description: body.description,
        })
        .returning();
      return row;
    });
    if (!created) throw new Error('insert sem retorno');
    await audit(
      app.database,
      { userId: req.userId, action: 'transaction.create', entity: 'transaction', entityId: created.id, ip: req.ip },
      req.log,
    );
    return reply.code(201).send(omitUser(created));
  });

  // Categoria, descrição e carteira. Valor, data e tipo não mudam (apague e lance de novo).
  app.patch('/api/transactions/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({
        categoryId: uuidSchema.nullable().optional(),
        description: z.string().trim().max(200).optional(),
        walletId: uuidSchema.optional(),
      })
      .refine((b) => Object.keys(b).length > 0, 'nada para alterar')
      .parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [current] = await tx.select().from(transactions).where(eq(transactions.id, id)).for('update');
      if (!current) throw new HttpError(404, 'not_found');
      if (body.description !== undefined && (current.source === 'charge' || current.source === 'installment')) {
        throw new HttpError(409, 'locked_description');
      }
      if (body.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, body.categoryId)).limit(1);
        if (!cat || cat.kind !== current.kind) throw new HttpError(422, 'invalid_category');
      }
      // Trocar a carteira é só reclassificar (Negócio x Pessoal) quando a conta bancária é uma só.
      if (body.walletId && body.walletId !== current.walletId) {
        if (current.source === 'charge' || current.source === 'installment') throw new HttpError(409, 'locked_wallet');
        const [target] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, body.walletId)).limit(1);
        if (!target) throw new HttpError(404, 'not_found');
        if (current.externalId) {
          const [clash] = await tx
            .select({ id: transactions.id })
            .from(transactions)
            .where(and(eq(transactions.walletId, target.id), eq(transactions.externalId, current.externalId)))
            .limit(1);
          if (clash) throw new HttpError(409, 'conflict');
        }
      }
      const [updated] = await tx.update(transactions).set(body).where(eq(transactions.id, id)).returning();
      return updated ?? current;
    });
    await audit(
      app.database,
      { userId: req.userId, action: 'transaction.update', entity: 'transaction', entityId: id, ip: req.ip },
      req.log,
    );
    return omitUser(row);
  });

  app.delete('/api/transactions/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [row] = await tx.select().from(transactions).where(eq(transactions.id, id)).limit(1);
      if (!row) throw new HttpError(404, 'not_found');
      // Recebimentos de cobrança só saem cancelando a cobrança, para não desencontrar os dois lados.
      if (row.source === 'charge') throw new HttpError(409, 'charge_transaction');
      if (row.source === 'installment') throw new HttpError(409, 'installment_transaction');
      await tx.delete(transactions).where(eq(transactions.id, id));
    });
    await audit(
      app.database,
      { userId: req.userId, action: 'transaction.delete', entity: 'transaction', entityId: id, ip: req.ip },
      req.log,
    );
    return reply.code(204).send();
  });
}
