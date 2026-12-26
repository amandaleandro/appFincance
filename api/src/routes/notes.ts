import { and, eq, gte, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lockData, type Tx } from '../db/client.js';
import { transactions, wallets } from '../db/schema.js';
import { defaultWalletId } from '../lib/balance.js';
import { audit } from '../lib/audit.js';
import { mergeDuplicates } from '../lib/duplicates.js';
import { suggestCategoriesFor } from '../lib/category-suggest.js';
import { todayIn } from '../lib/dates.js';
import { HttpError } from '../lib/http.js';
import { parseNotes, type NoteRow } from '../lib/notes.js';

const MAX_TEXT = 30_000;
const MAX_ROWS = 500;
const body = z.object({ text: z.string().min(1).max(MAX_TEXT) });
const confirmBody = body.extend({ skip: z.array(z.number().int().min(1)).max(MAX_ROWS).default([]), walletId: z.string().uuid().optional() });

const key = (r: { date: string; kind: string; cents: number; description: string }) =>
  `${r.date}|${r.kind}|${r.cents}|${r.description.trim().toLowerCase()}`;
/** Mesma data, tipo e valor, sem olhar o texto: o extrato descreve diferente do que a pessoa anotou. */
const loose = (r: { date: string; kind: string; cents: number }) => `${r.date}|${r.kind}|${r.cents}`;

export async function noteRoutes(app: FastifyInstance) {
  const { withUser } = app.database;
  const route = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  /** Lê o texto e marca o que já existe (mesma data, tipo e valor; o texto pode ser diferente): colar duas vezes não duplica. */
  async function plan(tx: Tx, text: string) {
    const parsed = parseNotes(text, todayIn(app.config.TIMEZONE));
    if (parsed.rows.length > MAX_ROWS) throw new HttpError(413, 'too_many_rows');
    const dates = parsed.rows.map((r) => r.date).sort();
    const existing = dates.length
      ? await tx
          .select({ date: transactions.occurredOn, kind: transactions.kind, cents: transactions.amountCents, description: transactions.description })
          .from(transactions)
          .where(and(gte(transactions.occurredOn, dates[0]!), lte(transactions.occurredOn, dates[dates.length - 1]!)))
      : [];
    const left = new Map<string, number>();
    for (const e of existing) left.set(key(e), (left.get(key(e)) ?? 0) + 1);
    const cats = await suggestCategoriesFor(tx, parsed.rows.map((r) => ({ memo: r.description, kind: r.kind })), app.config.APP_PROFILE);
    const looseLeft = new Map<string, number>();
    for (const e of existing) looseLeft.set(loose(e), (looseLeft.get(loose(e)) ?? 0) + 1);
    // 1ª passada: igual em tudo. 2ª: só data, tipo e valor (o lançamento já veio do extrato com outro texto).
    const dup = parsed.rows.map((r) => {
      const n = left.get(key(r)) ?? 0;
      if (n === 0) return false;
      left.set(key(r), n - 1);
      looseLeft.set(loose(r), (looseLeft.get(loose(r)) ?? 1) - 1);
      return true;
    });
    const rows = parsed.rows.map((r: NoteRow, i) => {
      let duplicate = dup[i]!;
      if (!duplicate && (looseLeft.get(loose(r)) ?? 0) > 0) {
        looseLeft.set(loose(r), looseLeft.get(loose(r))! - 1);
        duplicate = true;
      }
      return { ...r, duplicate, category: cats[i] ?? null };
    });
    return { rows, ignored: parsed.ignored };
  }

  app.post('/api/notes/preview', route, async (req) => {
    const { text } = body.parse(req.body);
    const p = await withUser(req.userId, (tx) => plan(tx, text));
    return {
      total: p.rows.length,
      duplicates: p.rows.filter((r) => r.duplicate).length,
      ignored: p.ignored,
      items: p.rows.map((r) => ({
        line: r.line,
        date: r.date,
        kind: r.kind,
        amountCents: r.cents,
        description: r.description,
        duplicate: r.duplicate,
        category: r.category?.name ?? null,
      })),
    };
  });

  app.post('/api/notes/confirm', route, async (req) => {
    const b = confirmBody.parse(req.body);
    const skip = new Set(b.skip);
    const result = await withUser(req.userId, async (tx) => {
      // a conferência e a gravação ficam juntas: duas pessoas confirmando a mesma lista não duplicam
      await lockData(tx, req.userId);
      const p = await plan(tx, b.text);
      const target = { id: b.walletId ?? (await defaultWalletId(tx)) };
      if (b.walletId) {
        const [w] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, b.walletId)).limit(1);
        if (!w) throw new HttpError(404, 'not_found');
      }
      if (!target.id) throw new HttpError(409, 'no_wallet');
      let imported = 0;
      let duplicates = 0;
      let skipped = 0;
      for (const r of p.rows) {
        if (r.duplicate) {
          duplicates++;
          continue;
        }
        if (skip.has(r.line)) {
          skipped++;
          continue;
        }
        await tx.insert(transactions).values({
          userId: req.userId,
          walletId: target.id,
          categoryId: r.category?.id ?? null,
          kind: r.kind,
          amountCents: r.cents,
          occurredOn: r.date,
          description: r.description,
          source: 'manual',
        });
        imported++;
      }
      const merged = await mergeDuplicates(tx);
      return { imported, duplicates, skipped, ignored: p.ignored.length, merged };
    });
    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'notes.import', ip: req.ip, meta: result }, req.log);
    return result;
  });
}
