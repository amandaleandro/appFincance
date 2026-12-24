import { and, asc, eq, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { accounts, entries, users } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { suggestCategoriesFor } from '../lib/category-suggest.js';
import { investmentHint, memoText, mentionsHolder } from '../lib/categorize.js';
import { addDays, daysBetween, todayIn } from '../lib/dates.js';
import { HttpError, uuidSchema } from '../lib/http.js';
import { MAX_STATEMENT_CHARS, parseStatementAny, type StatementEntry } from '../lib/statement.js';
import { findDuplicates, mergeDuplicates } from '../lib/v2-duplicates.js';
import { plural } from '../lib/words.js';
import { closeIfDone } from './v2-bills.js';

/** Quantos dias de diferença ainda contam como o "mesmo" lançamento (data do banco x data digitada). */
const MATCH_WINDOW_DAYS = 3;
/** Conta a pagar: valor exato e data do extrato até 5 dias antes ou depois do vencimento. */
const BILL_WINDOW_DAYS = 5;

type Status = 'new' | 'duplicate' | 'match' | 'bill';
interface PlanItem {
  entry: StatementEntry;
  cents: number; // com sinal: negativo sai
  status: Status;
  match?: { id: string; occurredOn: string; description: string };
  bill?: { partId: string; name: string; number: number; totalCount: number; dueOn: string };
  /** Transferência entre contas da própria pessoa: não é gasto nem ganho. */
  own?: boolean;
  category?: { id: string; name: string };
  /** Aplicação ou resgate: pode virar transferência para um investimento (ou meta). */
  invest?: { kind: 'deposit' | 'withdrawal'; suggestedId: string | null };
}

const body = z.object({ accountId: uuidSchema, content: z.string().min(1).max(MAX_STATEMENT_CHARS) });
const confirmBody = body.extend({
  /** linha do extrato → importar como novo ('new') ou ignorar ('skip') */
  overrides: z.record(z.string().max(100), z.enum(['new', 'skip'])).default({}),
  /** linha do extrato → conta de investimento ou meta que recebe (ou devolve) o dinheiro */
  targets: z.record(z.string().max(100), uuidSchema).default({}),
  /** acertar a conta para o saldo que o extrato informa (padrão: sim, para a conta sempre bater com o banco) */
  setBalance: z.boolean().default(true),
  /** extratos sem saldo (como o CSV do Nubank): o saldo que a pessoa vê no app do banco, hoje */
  typedBalanceCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
});

const extId = (fitid: string) => `stmt:${fitid}`;

/** Saldo da conta numa data: saldo inicial mais o que foi movimentado até aquele dia (inclusive). */
async function balanceAsOf(tx: Tx, accountId: string, on: string): Promise<number> {
  const [r] = (
    await tx.execute(sql`select a.opening_cents + coalesce((select sum(e.amount_cents) from entries e where e.account_id = a.id and e.occurred_on <= ${on}::date), 0) as bal from accounts a where a.id = ${accountId}`)
  ).rows as { bal: string }[];
  return Number(r?.bal ?? 0);
}

async function buildPlan(tx: Tx, userId: string, accountId: string, list: StatementEntry[], holder: string | null): Promise<PlanItem[]> {
  const [acc] = await tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accountId));
  if (!acc) throw new HttpError(404, 'account_not_found');

  const ids = list.map((e) => extId(e.fitid));
  const known = new Set(
    (await tx.select({ e: entries.externalId }).from(entries).where(and(eq(entries.accountId, accountId), inArray(entries.externalId, ids)))).map((r) => r.e),
  );

  const dates = list.map((e) => e.date).sort();
  const candidates = await tx
    .select()
    .from(entries)
    .where(
      and(
        eq(entries.accountId, accountId),
        eq(entries.kind, 'normal'),
        isNull(entries.externalId),
        gte(entries.occurredOn, addDays(dates[0]!, -MATCH_WINDOW_DAYS)),
        lte(entries.occurredOn, addDays(dates[dates.length - 1]!, MATCH_WINDOW_DAYS)),
      ),
    )
    .orderBy(asc(entries.createdAt));
  const used = new Set<string>();

  const items: PlanItem[] = list.map((entry) => ({ entry, cents: entry.amountCents, status: known.has(extId(entry.fitid)) ? 'duplicate' : 'new' }));

  for (const item of [...items].sort((a, b) => a.entry.date.localeCompare(b.entry.date))) {
    if (item.status !== 'new') continue;
    let best: (typeof candidates)[number] | undefined;
    let bestDiff = Infinity;
    for (const c of candidates) {
      if (used.has(c.id) || c.amountCents !== item.cents) continue;
      const diff = Math.abs(daysBetween(c.occurredOn, item.entry.date));
      if (diff <= MATCH_WINDOW_DAYS && diff < bestDiff) {
        best = c;
        bestDiff = diff;
      }
    }
    if (best) {
      used.add(best.id);
      item.status = 'match';
      item.match = { id: best.id, occurredOn: best.occurredOn, description: best.description };
    }
  }

  const [me] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, userId));
  const holders = [me?.name, holder].filter((h): h is string => !!h);
  for (const item of items) if (item.status === 'new' && mentionsHolder(item.entry.memo, holders)) item.own = true;

  await matchBills(tx, items);
  const todo = items.filter((i) => i.status === 'new' && !i.own);
  const found = await suggestCategoriesFor(tx, todo.map((i) => ({ memo: i.entry.memo, kind: i.cents < 0 ? ('expense' as const) : ('income' as const) })));
  todo.forEach((item, n) => {
    if (found[n]) item.category = found[n]!;
  });
  await suggestInvestments(tx, items);
  return items;
}

/** Parcelas em aberto que casam com linhas "novas": valor igual, data dentro da janela, sem empate. */
async function matchBills(tx: Tx, items: PlanItem[]) {
  const cands = items.filter((i) => i.status === 'new' && !i.own);
  if (cands.length === 0) return;
  const dates = cands.map((i) => i.entry.date).sort();
  const rows = (
    await tx.execute(sql`
      select p.id, p.number, p.due_on, p.amount_cents, b.name, b.direction,
        (select count(*) from bill_parts x where x.bill_id = p.bill_id and x.status <> 'canceled') as total_count
      from bill_parts p join bills b on b.id = p.bill_id
      where p.status = 'pending' and b.status = 'active'
        and p.due_on >= ${addDays(dates[0]!, -BILL_WINDOW_DAYS)}::date and p.due_on <= ${addDays(dates[dates.length - 1]!, BILL_WINDOW_DAYS)}::date`)
  ).rows as Record<string, string | number>[];
  const parts = rows.map((r) => ({
    partId: String(r.id),
    direction: String(r.direction),
    name: String(r.name),
    number: Number(r.number),
    totalCount: Number(r.total_count),
    dueOn: String(r.due_on).slice(0, 10),
    cents: Number(r.amount_cents),
  }));
  const used = new Set<string>();
  for (const item of [...cands].sort((a, b) => a.entry.date.localeCompare(b.entry.date))) {
    const near = parts
      .filter((p) => !used.has(p.partId) && p.cents === Math.abs(item.cents) && p.direction === (item.cents < 0 ? 'pay' : 'receive'))
      .map((p) => ({ p, diff: Math.abs(daysBetween(p.dueOn, item.entry.date)) }))
      .filter((x) => x.diff <= BILL_WINDOW_DAYS)
      .sort((x, y) => x.diff - y.diff);
    const best = near[0];
    if (!best || (near[1] && near[1].diff === best.diff)) continue; // melhor não baixar a conta errada
    used.add(best.p.partId);
    item.status = 'bill';
    item.bill = { partId: best.p.partId, name: best.p.name, number: best.p.number, totalCount: best.p.totalCount, dueOn: best.p.dueOn };
  }
}

/** Marca aplicação/resgate e sugere o investimento: o que tem o nome na descrição, ou o único que existe. */
async function suggestInvestments(tx: Tx, items: PlanItem[]) {
  const active = await tx.select({ id: accounts.id, name: accounts.name }).from(accounts).where(and(eq(accounts.kind, 'investment'), isNull(accounts.archivedAt)));
  for (const item of items) {
    if (item.status !== 'new' || item.own) continue;
    const kind = investmentHint(item.entry.memo, item.cents < 0 ? 'expense' : 'income');
    if (!kind) continue;
    const text = memoText(item.entry.memo);
    const byName = active.filter((i) => memoText(i.name).length >= 3 && text.includes(memoText(i.name)));
    const suggested = byName.length === 1 ? byName[0]! : active.length === 1 ? active[0]! : null;
    item.invest = { kind, suggestedId: suggested?.id ?? null };
  }
}

const count = (items: PlanItem[], s: Status) => items.filter((i) => i.status === s).length;

function describe(i: PlanItem): string {
  if (i.status === 'duplicate') return 'Já importado antes.';
  if (i.own) return 'Parece transferência entre suas contas. Fica de fora.';
  if (i.status === 'match' && i.match) return `Parece o lançamento "${i.match.description || 'sem nome'}" que você anotou. Vou juntar os dois.`;
  if (i.status === 'bill' && i.bill) return `Parece a conta "${i.bill.name}" (${i.bill.number}/${i.bill.totalCount}). Vou marcar como paga.`;
  if (i.invest) return i.invest.kind === 'deposit' ? 'Parece uma aplicação.' : 'Parece um resgate.';
  return 'Novo.';
}

export async function v2ImportRoutes(app: FastifyInstance) {
  const { withUser } = app.database;
  const route = { bodyLimit: MAX_STATEMENT_CHARS * 2 + 10_000, config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  /** Prévia: não grava nada. */
  app.post('/api/v2/imports/preview', route, async (req) => {
    const b = body.parse(req.body);
    const { format, entries: list, holder, balance } = await parseStatementAny(b.content);
    const items = await withUser(req.userId, (tx) => buildPlan(tx, req.userId, b.accountId, list, holder));
    const fresh = count(items, 'new');
    const lastDay = list.map((e) => e.date).sort().pop()!;
    const asOf = balance?.on ?? lastDay;
    const current = balance ? await withUser(req.userId, (tx) => balanceAsOf(tx, b.accountId, asOf)) : null;
    return {
      balanceCheck: balance
        ? {
            statementCents: balance.cents,
            on: asOf,
            appCents: current,
            message: current === balance.cents ? 'O saldo do extrato já bate com o do app.' : 'O extrato informa o saldo da conta. Depois de importar, eu acerto o saldo do app para bater com o do banco.',
          }
        : { statementCents: null, on: null, appCents: null, message: 'Este extrato não informa o saldo. Digite o saldo que aparece no app do seu banco para a conta ficar certa.' },
      format,
      statementBalance: balance,
      total: items.length,
      counts: { new: fresh, duplicate: count(items, 'duplicate'), match: count(items, 'match'), bill: count(items, 'bill'), own: items.filter((i) => i.own).length, invest: items.filter((i) => i.invest).length },
      message: `Encontrei ${plural(items.length, 'movimentação', 'movimentações')}: ${fresh} ${fresh === 1 ? 'nova' : 'novas'}, ${count(items, 'duplicate')} já importadas.`,
      items: items.map((i) => ({
        fitid: i.entry.fitid,
        date: i.entry.date,
        amountCents: i.cents,
        memo: i.entry.memo,
        status: i.status,
        label: describe(i),
        match: i.match ?? null,
        bill: i.bill ?? null,
        own: i.own ?? false,
        category: i.category?.name ?? null,
        invest: i.invest ?? null,
      })),
    };
  });

  /** Confirmação: refaz o cruzamento no servidor (nunca confia na prévia) e aplica tudo numa transação. Idempotente. */
  app.post('/api/v2/imports/confirm', route, async (req) => {
    const b = confirmBody.parse(req.body);
    const { entries: list, holder, balance } = await parseStatementAny(b.content);

    const result = await withUser(req.userId, async (tx) => {
      const items = await buildPlan(tx, req.userId, b.accountId, list, holder);
      const out = { imported: 0, reconciled: 0, billsPaid: 0, skipped: 0, ownTransfers: 0, moved: 0, merged: 0, duplicates: count(items, 'duplicate'), balanceCents: undefined as number | undefined };
      const targets = new Map(
        (await tx.select({ id: accounts.id }).from(accounts).where(and(inArray(accounts.kind, ['investment', 'goal']), isNull(accounts.archivedAt)))).map((r) => [r.id, true] as const),
      );
      for (const item of items) {
        const override = b.overrides[item.entry.fitid];
        if (item.status === 'duplicate') continue;
        if (override === 'skip') {
          out.skipped++;
          continue;
        }
        if (item.own && override !== 'new') {
          // Pix entre contas da própria pessoa: não é gasto nem ganho, mas mexe no saldo desta conta.
          // Vira uma perna de transferência (a outra perna entra quando o extrato da outra conta for importado).
          const made = await tx
            .insert(entries)
            .values({ userId: req.userId, accountId: b.accountId, occurredOn: item.entry.date, amountCents: item.cents, kind: 'transfer', transferId: crypto.randomUUID(), description: item.entry.memo.slice(0, 200), externalId: extId(item.entry.fitid) })
            .onConflictDoNothing()
            .returning({ id: entries.id });
          if (made.length > 0) out.ownTransfers++;
          continue;
        }
        const target = b.targets[item.entry.fitid];
        if (target && override !== 'new') {
          if (!targets.has(target)) throw new HttpError(422, 'invalid_target');
          // Sai da conta do extrato e entra no investimento/meta (ou o contrário, no resgate). Não é gasto nem ganho.
          const transferId = crypto.randomUUID();
          const made = await tx
            .insert(entries)
            .values({ userId: req.userId, accountId: b.accountId, occurredOn: item.entry.date, amountCents: item.cents, kind: 'transfer', transferId, description: item.entry.memo.slice(0, 200), externalId: extId(item.entry.fitid) })
            .onConflictDoNothing()
            .returning({ id: entries.id });
          if (made.length > 0) {
            await tx.insert(entries).values({ userId: req.userId, accountId: target, occurredOn: item.entry.date, amountCents: -item.cents, kind: 'transfer', transferId, description: item.entry.memo.slice(0, 200) });
            out.moved++;
          }
          continue;
        }
        if (item.status === 'match' && override !== 'new' && item.match) {
          const upd = await tx.update(entries).set({ externalId: extId(item.entry.fitid) }).where(and(eq(entries.id, item.match.id), isNull(entries.externalId))).returning({ id: entries.id });
          if (upd.length > 0) out.reconciled++;
          continue;
        }
        if (item.status === 'bill' && override !== 'new' && item.bill) {
          // Trava a parcela e confere de novo: se mudou desde a prévia, cai na importação normal.
          const [part] = (
            await tx.execute(sql`
              select p.id, p.bill_id, b.category_id from bill_parts p join bills b on b.id = p.bill_id
              where p.id = ${item.bill.partId} and p.status = 'pending' and p.amount_cents = ${Math.abs(item.cents)}
                and b.direction = ${item.cents < 0 ? 'pay' : 'receive'}
              for update of p`)
          ).rows as { id: string; bill_id: string; category_id: string | null }[];
          if (part) {
            const made = await tx
              .insert(entries)
              .values({ userId: req.userId, accountId: b.accountId, occurredOn: item.entry.date, amountCents: item.cents, categoryId: part.category_id, description: `${item.bill.name} (${item.bill.number}/${item.bill.totalCount})`.slice(0, 200), externalId: extId(item.entry.fitid) })
              .onConflictDoNothing()
              .returning({ id: entries.id });
            if (made[0]) {
              await tx.execute(sql`update bill_parts set status = 'paid', paid_on = ${item.entry.date}::date, entry_id = ${made[0].id}::uuid where id = ${part.id}`);
              await closeIfDone(tx, part.bill_id);
              out.billsPaid++;
            }
            continue;
          }
        }
        const made = await tx
          .insert(entries)
          .values({
            userId: req.userId,
            accountId: b.accountId,
            occurredOn: item.entry.date,
            amountCents: item.cents,
            categoryId: item.category?.id ?? null,
            description: (item.entry.memo || (item.cents > 0 ? 'Entrada' : 'Saída')).slice(0, 200),
            externalId: extId(item.entry.fitid),
            keepSeparate: override === 'new' && (item.status === 'match' || item.status === 'bill'),
          })
          .onConflictDoNothing()
          .returning({ id: entries.id });
        if (made.length > 0) out.imported++;
      }
      out.merged = await mergeDuplicates(tx);
      const target = b.typedBalanceCents !== undefined ? { cents: b.typedBalanceCents, on: todayIn(app.config.TIMEZONE) } : b.setBalance && balance ? { cents: balance.cents, on: balance.on ?? list.map((e) => e.date).sort().pop()! } : null;
      if (target) {
        const diff = target.cents - (await balanceAsOf(tx, b.accountId, target.on));
        if (diff !== 0) {
          await tx.insert(entries).values({ userId: req.userId, accountId: b.accountId, occurredOn: target.on, amountCents: diff, description: 'Acerto de saldo pelo extrato' });
        }
        out.balanceCents = target.cents;
      }
      return out;
    });

    await audit(app.database, { userId: req.userId, action: 'import.confirm', ip: req.ip, meta: result }, req.log);
    return {
      ...result,
      message: `Pronto: ${plural(result.imported, 'movimentação importada', 'movimentações importadas')}${result.reconciled ? `, ${result.reconciled} juntada${result.reconciled === 1 ? '' : 's'} com o que você já tinha anotado` : ''}${result.billsPaid ? `, ${plural(result.billsPaid, 'conta marcada como paga', 'contas marcadas como pagas')}` : ''}.`,
    };
  });

  // ------------------------------------------------------------------ repetidos

  app.get('/api/v2/duplicates', async (req) =>
    withUser(req.userId, async (tx) => ({
      items: (await findDuplicates(tx)).slice(0, 300).map(({ keep, drop }) => ({
        dropId: drop.id,
        date: drop.occurredOn,
        amountCents: drop.amountCents,
        manualDescription: drop.description,
        statementDescription: keep.description,
      })),
    })),
  );

  app.post('/api/v2/duplicates/merge', async (req) => {
    const { ids } = z.object({ ids: z.array(uuidSchema).min(1).max(300) }).parse(req.body);
    return { removed: await withUser(req.userId, (tx) => mergeDuplicates(tx, ids)) };
  });

  /** Arruma tudo sozinho: o app chama ao abrir, então ninguém precisa ajustar nada à mão. */
  app.post('/api/v2/duplicates/auto', async (req) => ({ removed: await withUser(req.userId, (tx) => mergeDuplicates(tx)) }));
}
