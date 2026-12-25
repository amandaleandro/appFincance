import { and, asc, desc, eq, gte, lt, ne, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ensureDefaultCategories } from '../auth/seed.js';
import { budgets, categories, transactions, wallets } from '../db/schema.js';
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

  app.patch('/api/categories/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const { name } = z.object({ name: z.string().trim().min(1).max(60) }).parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select().from(categories).where(eq(categories.id, id)).limit(1);
      if (!cur) throw new HttpError(404, 'not_found');
      const [dup] = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(and(eq(categories.kind, cur.kind), eq(categories.name, name), ne(categories.id, id)))
        .limit(1);
      if (dup) throw new HttpError(409, 'category_exists');
      const [u] = await tx
        .update(categories)
        .set({ name })
        .where(eq(categories.id, id))
        .returning({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId });
      return u!;
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'category.rename', entity: 'category', entityId: id, ip: req.ip }, req.log);
    return row;
  });

  // Apaga a categoria: os lançamentos ficam sem categoria (não somem). Recusa se tiver subcategorias.
  app.delete('/api/categories/:id', async (req, reply) => {
    const { id } = idParams.parse(req.params);
    await withUser(req.userId, async (tx) => {
      const [cur] = await tx.select().from(categories).where(eq(categories.id, id)).limit(1);
      if (!cur) throw new HttpError(404, 'not_found');
      const [child] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.parentId, id)).limit(1);
      if (child) throw new HttpError(409, 'category_has_children');
      await tx.update(transactions).set({ categoryId: null }).where(eq(transactions.categoryId, id));
      await tx.delete(budgets).where(eq(budgets.categoryId, id));
      await tx.delete(categories).where(eq(categories.id, id));
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'category.delete', entity: 'category', entityId: id, ip: req.ip }, req.log);
    return reply.code(204).send();
  });

  // Cria o que falta da árvore padrão (subcategorias inclusive), sem mexer no que já existe.
  app.post('/api/categories/defaults', async (req) => {
    const added = await withUser(req.userId, (tx) => ensureDefaultCategories(tx, req.userId, app.config.APP_PROFILE));
    return { added };
  });

  // Busca por texto em todos os meses (descrição). Limite de 100 resultados, os mais recentes primeiro.
  app.get('/api/transactions/search', async (req) => {
    const { q } = z.object({ q: z.string().trim().min(2).max(60) }).parse(req.query);
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const rows = await withUser(req.userId, (tx) =>
      tx
        .select()
        .from(transactions)
        .where(sql`${transactions.description} ilike ${like}`)
        .orderBy(desc(transactions.occurredOn), desc(transactions.createdAt))
        .limit(100),
    );
    return { items: rows.map(omitUser) };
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
      { userId: req.actorId, ownerId: req.userId, action: 'transaction.create', entity: 'transaction', entityId: created.id, ip: req.ip },
      req.log,
    );
    return reply.code(201).send(omitUser(created));
  });

  // Qualquer lançamento manual ou importado pode ser corrigido (valor, data, tipo, descrição, categoria).
  // Os que vêm de parcela da Agenda só mudam de categoria: valor e data se corrigem na Agenda.
  app.patch('/api/transactions/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({
        categoryId: uuidSchema.nullable().optional(),
        description: z.string().trim().max(200).optional(),
        walletId: uuidSchema.optional(),
        amountCents: centsSchema.min(1).optional(),
        occurredOn: dateSchema.optional(),
        kind: z.enum(['income', 'expense']).optional(),
      })
      .refine((b) => Object.keys(b).length > 0, 'nada para alterar')
      .parse(req.body);
    const row = await withUser(req.userId, async (tx) => {
      const [current] = await tx.select().from(transactions).where(eq(transactions.id, id)).for('update');
      if (!current) throw new HttpError(404, 'not_found');
      if (body.description !== undefined && (current.source === 'charge' || current.source === 'installment')) {
        throw new HttpError(409, 'locked_description');
      }
      const locked = current.source === 'charge' || current.source === 'installment';
      if (locked && (body.amountCents !== undefined || body.occurredOn !== undefined || body.kind !== undefined)) {
        throw new HttpError(409, 'locked_amount');
      }
      const kind = body.kind ?? current.kind;
      const patch: Record<string, unknown> = { ...body };
      if (body.categoryId) {
        const [cat] = await tx.select().from(categories).where(eq(categories.id, body.categoryId)).limit(1);
        if (!cat || cat.kind !== kind) throw new HttpError(422, 'invalid_category');
      } else if (body.kind && body.kind !== current.kind && body.categoryId === undefined) {
        patch.categoryId = null; // a categoria antiga era do outro tipo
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
      const [updated] = await tx.update(transactions).set(patch).where(eq(transactions.id, id)).returning();
      return updated ?? current;
    });
    await audit(
      app.database,
      { userId: req.actorId, ownerId: req.userId, action: 'transaction.update', entity: 'transaction', entityId: id, ip: req.ip },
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
      { userId: req.actorId, ownerId: req.userId, action: 'transaction.delete', entity: 'transaction', entityId: id, ip: req.ip },
      req.log,
    );
    return reply.code(204).send();
  });
}
