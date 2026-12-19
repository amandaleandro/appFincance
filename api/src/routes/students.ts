import { asc, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { students } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { centsSchema, HttpError, idParams, omitUser } from '../lib/http.js';

const studentFields = {
  name: z.string().trim().min(1).max(120),
  phone: z.string().trim().max(30).nullish(),
  planName: z.string().trim().min(1).max(60),
  amountCents: centsSchema,
  billingDay: z.number().int().min(1).max(28),
};

export async function studentRoutes(app: FastifyInstance) {
  const { withUser } = app.database;

  app.get('/api/students', async (req) => {
    const rows = await withUser(req.userId, (tx) =>
      tx.select().from(students).orderBy(desc(students.active), asc(students.name)),
    );
    return { items: rows.map(omitUser) };
  });

  app.post('/api/students', async (req, reply) => {
    const body = z.object({ ...studentFields, planName: studentFields.planName.default('Mensal') }).parse(req.body);
    const [row] = await withUser(req.userId, (tx) =>
      tx
        .insert(students)
        .values({
          userId: req.userId,
          name: body.name,
          phone: body.phone ?? null,
          planName: body.planName,
          amountCents: body.amountCents,
          billingDay: body.billingDay,
        })
        .returning(),
    );
    if (!row) throw new Error('insert sem retorno');
    await audit(app.database, { userId: req.userId, action: 'student.create', entity: 'student', entityId: row.id, ip: req.ip }, req.log);
    return reply.code(201).send(omitUser(row));
  });

  // Não há DELETE: aluno que sai é desativado (`active: false`), e o histórico de cobranças fica.
  app.patch('/api/students/:id', async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({
        name: studentFields.name,
        phone: studentFields.phone,
        planName: studentFields.planName,
        amountCents: studentFields.amountCents,
        billingDay: studentFields.billingDay,
        active: z.boolean(),
      })
      .partial()
      .refine((b) => Object.keys(b).length > 0, 'nada para atualizar')
      .parse(req.body);

    const [row] = await withUser(req.userId, (tx) => tx.update(students).set(body).where(eq(students.id, id)).returning());
    if (!row) throw new HttpError(404, 'not_found');
    await audit(app.database, { userId: req.userId, action: 'student.update', entity: 'student', entityId: id, ip: req.ip }, req.log);
    return omitUser(row);
  });
}
