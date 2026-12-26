import { and, asc, eq, gte, inArray, isNull, lte } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Profile } from '../config.js';
import { lockData, type Tx } from '../db/client.js';
import { setBalance as setAccountBalance } from '../lib/balance.js';
import { mergeDuplicates } from '../lib/duplicates.js';
import { goalContributions, goals, investmentMovements, investments, transactions, users, wallets } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { addDays, daysBetween, todayIn } from '../lib/dates.js';
import { HttpError, uuidSchema } from '../lib/http.js';
import { closeIfDone } from './contracts.js';
import { suggestCategoriesFor } from '../lib/category-suggest.js';
import { investmentHint, memoText, mentionsHolder } from '../lib/categorize.js';
import { MAX_STATEMENT_CHARS, parseStatementAny, type StatementEntry } from '../lib/statement.js';

/** Quantos dias de diferença ainda contam como o "mesmo" lançamento (data do banco x data lançada). */
const MATCH_WINDOW_DAYS = 3;

/**
 * Conta a pagar: o valor tem de ser exatamente o da parcela e a data do extrato, no máximo
 * 5 dias antes ou depois do vencimento. Fora disso nada é sugerido nem alterado.
 */
const BILL_WINDOW_DAYS = 5;

type Status = 'new' | 'duplicate' | 'match' | 'bill';
interface Bill {
  installmentId: string;
  name: string;
  number: number;
  totalCount: number;
  dueOn: string;
}
interface PlanItem {
  entry: StatementEntry;
  kind: 'income' | 'expense';
  cents: number;
  status: Status;
  match?: { id: string; occurredOn: string; description: string };
  bill?: Bill;
  /** Pix entre contas da própria pessoa: não é gasto nem ganho, fica de fora a menos que ela peça. */
  own?: boolean;
  category?: { id: string; name: string };
  /** Aplicação ou resgate: pode virar movimento de um investimento em vez de gasto/ganho. */
  invest?: { kind: 'deposit' | 'withdrawal'; suggestedId: string | null };
}

const body = z.object({ walletId: uuidSchema, content: z.string().min(1).max(MAX_STATEMENT_CHARS) });
const confirmBody = body.extend({
  overrides: z.record(z.string().max(100), z.enum(['new', 'skip'])).default({}),
  // linha do extrato -> investimento que recebe a aplicação ou o resgate
  investments: z.record(z.string().max(100), uuidSchema).default({}),
  // linha do extrato -> meta que recebe o valor como aporte (além do investimento ou do gasto)
  goals: z.record(z.string().max(100), uuidSchema).default({}),
  // usar o saldo que o extrato informa como saldo da conta
  setBalance: z.boolean().default(false),
  // saldo digitado pela pessoa (hoje) para ESTA conta; vale em vez do saldo do extrato
  typedBalanceCents: z.number().int().min(-1_000_000_000_000).max(1_000_000_000_000).optional(),
});

const externalId = (fitid: string) => `stmt:${fitid}`;

/**
 * Cruza o extrato com o que já existe (em qualquer carteira, pois a conta bancária é uma só):
 * - duplicate: o identificador do banco já foi importado;
 * - match: há um lançamento manual igual (tipo e valor) até 3 dias de diferença, ainda sem vínculo;
 * - new: não existe nada parecido.
 * Cada lançamento manual concilia com no máximo uma linha do extrato.
 */
async function buildPlan(
  tx: Tx,
  userId: string,
  walletId: string,
  entries: StatementEntry[],
  holder: string | null,
  profile: Profile,
): Promise<PlanItem[]> {
  const [wallet] = await tx.select({ id: wallets.id }).from(wallets).where(eq(wallets.id, walletId)).limit(1);
  if (!wallet) throw new HttpError(404, 'not_found');

  const ids = entries.map((e) => externalId(e.fitid));
  const known = new Set(
    [
      ...(await tx
        .select({ e: transactions.externalId })
        .from(transactions)
        // em todas as carteiras: o extrato é de uma conta só, e a carteira é só uma etiqueta
        .where(inArray(transactions.externalId, ids))),
      // aplicações e resgates já levados para um investimento também contam como importados
      ...(await tx.select({ e: investmentMovements.externalId }).from(investmentMovements).where(inArray(investmentMovements.externalId, ids))),
    ].map((r) => r.e),
  );

  const dates = entries.map((e) => e.date).sort();
  const candidates = await tx
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.source, 'manual'),
        isNull(transactions.externalId),
        gte(transactions.occurredOn, addDays(dates[0]!, -MATCH_WINDOW_DAYS)),
        lte(transactions.occurredOn, addDays(dates[dates.length - 1]!, MATCH_WINDOW_DAYS)),
      ),
    )
    .orderBy(asc(transactions.createdAt));
  const used = new Set<string>();

  const items: PlanItem[] = entries.map((entry) => ({
    entry,
    kind: entry.amountCents < 0 ? 'expense' : 'income',
    cents: Math.abs(entry.amountCents),
    status: known.has(externalId(entry.fitid)) ? 'duplicate' : 'new',
  }));

  for (const item of [...items].sort((a, b) => a.entry.date.localeCompare(b.entry.date))) {
    if (item.status !== 'new') continue;
    let best: (typeof candidates)[number] | undefined;
    let bestDiff = Infinity;
    for (const c of candidates) {
      if (used.has(c.id) || c.kind !== item.kind || c.amountCents !== item.cents) continue;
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

  // Pix entre as próprias contas (nome do titular na descrição) não entra na conta.
  const [me] = await tx.select({ name: users.displayName }).from(users).where(eq(users.id, userId)).limit(1);
  const holders = [me?.name, holder].filter((h): h is string => !!h);
  for (const item of items) if (item.status === 'new' && mentionsHolder(item.entry.memo, holders)) item.own = true;

  await matchBills(tx, items);
  await suggestCategories(tx, items, profile);
  await suggestInvestments(tx, items);
  return items;
}

/**
 * Parcelas pendentes (contratos ativos) que casam com linhas do extrato ainda "novas":
 * saída com conta a pagar, entrada com valor a receber.
 * Exige valor igual e data dentro da janela. Se mais de uma parcela empata em distância de data
 * para a mesma saída, não sugere nada (melhor não baixar a conta errada). Cada parcela casa uma vez.
 */
async function matchBills(tx: Tx, items: PlanItem[]) {
  const expenses = items.filter((i) => i.status === 'new' && !i.own);
  if (expenses.length === 0) return;
  const dates = expenses.map((i) => i.entry.date).sort();
  const rows = (
    await tx.execute(sql`
      select i.id, i.number, i.due_on, i.amount_cents, c.name, c.direction,
        (select count(*) from installments x where x.contract_id = i.contract_id and x.status <> 'canceled') as total_count
      from installments i
      join contracts c on c.id = i.contract_id
      where i.status = 'pending' and c.status = 'active'
        and i.due_on >= ${addDays(dates[0]!, -BILL_WINDOW_DAYS)}::date
        and i.due_on <= ${addDays(dates[dates.length - 1]!, BILL_WINDOW_DAYS)}::date`)
  ).rows as Record<string, string | number>[];
  const bills = rows.map((r) => ({
    installmentId: String(r.id),
    direction: String(r.direction),
    name: String(r.name),
    number: Number(r.number),
    totalCount: Number(r.total_count),
    dueOn: String(r.due_on).slice(0, 10),
    cents: Number(r.amount_cents),
  }));
  const used = new Set<string>();
  for (const item of [...expenses].sort((a, b) => a.entry.date.localeCompare(b.entry.date))) {
    const near = bills
      .filter(
        (b) =>
          !used.has(b.installmentId) &&
          b.cents === item.cents &&
          b.direction === (item.kind === 'expense' ? 'payable' : 'receivable'),
      )
      .map((b) => ({ b, diff: Math.abs(daysBetween(b.dueOn, item.entry.date)) }))
      .filter((x) => x.diff <= BILL_WINDOW_DAYS)
      .sort((x, y) => x.diff - y.diff);
    const best = near[0];
    if (!best || (near[1] && near[1].diff === best.diff)) continue;
    used.add(best.b.installmentId);
    item.status = 'bill';
    item.bill = {
      installmentId: best.b.installmentId,
      name: best.b.name,
      number: best.b.number,
      totalCount: best.b.totalCount,
      dueOn: best.b.dueOn,
    };
  }
}

/** Sugere a categoria pela descrição (só palavras claras) e só se a pessoa tiver essa categoria. */
async function suggestCategories(tx: Tx, items: PlanItem[], profile: Profile) {
  const todo = items.filter((i) => i.status === 'new' && !i.own);
  const found = await suggestCategoriesFor(tx, todo.map((i) => ({ memo: i.entry.memo, kind: i.kind })), profile);
  todo.forEach((item, n) => {
    const hit = found[n];
    if (hit) item.category = hit;
  });
}

/** Marca aplicação/resgate e sugere o investimento: o que tem o nome na descrição, ou o único que existe. */
async function suggestInvestments(tx: Tx, items: PlanItem[]) {
  const active = await tx.select({ id: investments.id, name: investments.name }).from(investments).where(eq(investments.status, 'active'));
  for (const item of items) {
    if (item.status !== 'new' || item.own) continue;
    const kind = investmentHint(item.entry.memo, item.kind);
    if (!kind) continue;
    const text = memoText(item.entry.memo);
    const byName = active.filter((i) => memoText(i.name).length >= 3 && text.includes(memoText(i.name)));
    const suggested = byName.length === 1 ? byName[0]! : active.length === 1 ? active[0]! : null;
    item.invest = { kind, suggestedId: suggested?.id ?? null };
  }
}

const count = (items: PlanItem[], status: Status) => items.filter((i) => i.status === status).length;

export async function importRoutes(app: FastifyInstance) {
  const { withUser } = app.database;
  const route = {
    bodyLimit: MAX_STATEMENT_CHARS * 2 + 10_000,
    config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
  };

  // Prévia: não grava nada.
  app.post('/api/imports/preview', route, async (req) => {
    const b = body.parse(req.body);
    const { format, entries, holder, balance } = await parseStatementAny(b.content);
    const items = await withUser(req.userId, (tx) => buildPlan(tx, req.userId, b.walletId, entries, holder, app.config.APP_PROFILE));
    return {
      format,
      statementBalance: balance,
      total: items.length,
      counts: {
        new: count(items, 'new'),
        duplicate: count(items, 'duplicate'),
        match: count(items, 'match'),
        bill: count(items, 'bill'),
        own: items.filter((i) => i.own).length,
        invest: items.filter((i) => i.invest).length,
      },
      items: items.map((i) => ({
        fitid: i.entry.fitid,
        date: i.entry.date,
        kind: i.kind,
        amountCents: i.cents,
        memo: i.entry.memo,
        status: i.status,
        match: i.match ?? null,
        bill: i.bill ?? null,
        own: i.own ?? false,
        category: i.category?.name ?? null,
        invest: i.invest ?? null,
      })),
    };
  });

  // Confirmação: refaz o cruzamento no servidor (nunca confia na prévia) e aplica tudo numa transação.
  // Idempotente: importar o mesmo arquivo de novo cai em "duplicate".
  app.post('/api/imports/confirm', route, async (req) => {
    const b = confirmBody.parse(req.body);
    const { entries, holder, balance } = await parseStatementAny(b.content);

    const result = await withUser(req.userId, async (tx) => {
      // mesma fila das anotações e dos acertos de saldo: a conferência vale até gravar
      await lockData(tx, req.userId);
      const items = await buildPlan(tx, req.userId, b.walletId, entries, holder, app.config.APP_PROFILE);
      let imported = 0;
      let reconciled = 0;
      let billsPaid = 0;
      let skipped = 0;
      let transfers = 0;
      let invested = 0;
      let toGoals = 0;
      const activeGoals = new Set((await tx.select({ id: goals.id }).from(goals).where(eq(goals.status, 'active'))).map((r) => r.id));
      const addToGoal = async (fitid: string, cents: number, on: string) => {
        const goalId = b.goals[fitid];
        if (!goalId) return;
        if (!activeGoals.has(goalId)) throw new HttpError(422, 'invalid_goal');
        await tx.insert(goalContributions).values({ userId: req.userId, goalId, amountCents: cents, contributedOn: on });
        toGoals++;
      };
      const mine = new Set((await tx.select({ id: investments.id }).from(investments).where(eq(investments.status, 'active'))).map((r) => r.id));
      for (const item of items) {
        const override = b.overrides[item.entry.fitid];
        if (item.status === 'duplicate') continue;
        if (override === 'skip') {
          skipped++;
          continue;
        }
        if (item.own && override !== 'new') {
          transfers++;
          continue;
        }
        const target = b.investments[item.entry.fitid];
        if (item.invest && target && override !== 'new') {
          if (!mine.has(target)) throw new HttpError(422, 'invalid_investment');
          const made = await tx
            .insert(investmentMovements)
            .values({
              userId: req.userId,
              investmentId: target,
              kind: item.invest.kind,
              amountCents: item.cents,
              movedOn: item.entry.date,
              walletId: b.walletId ?? null,
              externalId: externalId(item.entry.fitid),
            })
            .onConflictDoNothing()
            .returning({ id: investmentMovements.id });
          if (made.length > 0) {
            invested++;
            await addToGoal(item.entry.fitid, item.cents, item.entry.date);
          }
          continue;
        }
        if (item.status === 'match' && override !== 'new' && item.match) {
          const updated = await tx
            .update(transactions)
            .set({ externalId: externalId(item.entry.fitid) })
            .where(and(eq(transactions.id, item.match.id), isNull(transactions.externalId)))
            .returning({ id: transactions.id });
          if (updated.length > 0) reconciled++;
          continue;
        }
        if (item.status === 'bill' && override !== 'new' && item.bill) {
          // Trava a parcela e confere de novo: se mudou desde a prévia, cai na importação normal.
          const [inst] = (
            await tx.execute(sql`
              select i.id, i.contract_id, c.category_id from installments i
              join contracts c on c.id = i.contract_id
              where i.id = ${item.bill.installmentId} and i.status = 'pending' and i.amount_cents = ${item.cents}
                and c.direction = ${item.kind === 'expense' ? 'payable' : 'receivable'}
              for update of i`)
          ).rows as { id: string; contract_id: string; category_id: string | null }[];
          if (inst) {
            const description = `${item.bill.name} (${item.bill.number}/${item.bill.totalCount})`.slice(0, 200);
            const made = await tx.execute(sql`
              insert into transactions (user_id, wallet_id, category_id, kind, amount_cents, occurred_on, description, source, external_id)
              values (${req.userId}, ${b.walletId}, ${inst.category_id}::uuid, ${item.kind}, ${item.cents}, ${item.entry.date}::date,
                      ${description}, 'installment', ${externalId(item.entry.fitid)})
              on conflict (user_id, wallet_id, external_id) where external_id is not null do nothing
              returning id`);
            const trxId = (made.rows[0] as { id: string } | undefined)?.id;
            if (trxId) {
              await tx.execute(sql`
                update installments set status = 'paid', paid_on = ${item.entry.date}::date, transaction_id = ${trxId}::uuid
                where id = ${inst.id}`);
              await closeIfDone(tx, inst.contract_id);
              billsPaid++;
            }
            continue;
          }
        }
        const res = await tx.execute(sql`
          insert into transactions (user_id, wallet_id, category_id, kind, amount_cents, occurred_on, description, source, external_id, keep_separate)
          values (${req.userId}, ${b.walletId}, ${item.category?.id ?? null}::uuid, ${item.kind}, ${item.cents}, ${item.entry.date}::date,
                  ${item.entry.memo || (item.kind === 'income' ? 'Entrada' : 'Saída')}, 'import', ${externalId(item.entry.fitid)},
                  ${override === 'new' && (item.status === 'match' || item.status === 'bill')})
          on conflict (user_id, wallet_id, external_id) where external_id is not null do nothing
          returning id`);
        if (res.rows.length > 0) {
          imported++;
          await addToGoal(item.entry.fitid, item.cents, item.entry.date);
        }
      }
      const merged = await mergeDuplicates(tx);
      const summary = { imported, reconciled, billsPaid, skipped, transfers, invested, toGoals, duplicates: count(items, 'duplicate'), merged };
      if (b.typedBalanceCents !== undefined) {
        const newBalance = await setAccountBalance(tx, b.typedBalanceCents, todayIn(app.config.TIMEZONE), b.walletId);
        return { ...summary, balanceCents: newBalance };
      }
      if (b.setBalance && balance) {
        const lastDay = entries.map((e) => e.date).sort().pop() ?? '';
        const newBalance = await setAccountBalance(tx, balance.cents, balance.on ?? lastDay, b.walletId);
        return { ...summary, balanceCents: newBalance };
      }
      return summary;
    });

    await audit(app.database, { userId: req.actorId, ownerId: req.userId, action: 'import.confirm', ip: req.ip, meta: result }, req.log);
    return result;
  });
}
