import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, like, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Tx } from '../db/client.js';
import { categories, transactions, telegramLinkCodes, telegramLinks, users, wallets } from '../db/schema.js';
import { balanceAsOf, defaultWalletId } from '../lib/balance.js';
import { normalizeText } from '../lib/categorize.js';
import { todayIn } from '../lib/dates.js';
import { parseMessage } from '../lib/telegram-parse.js';
const brl = (cents: number) => `R$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type TelegramSender = (chatId: number, text: string) => Promise<void>;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** 8 caracteres, sempre com letra e número: assim nenhuma palavra comum (como "desfazer") vira código por engano. */
function newCode(): string {
  for (;;) {
    const c = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
    if (/[A-Z]/.test(c) && /[2-9]/.test(c)) return c;
  }
}

/** Envio real: só para api.telegram.org, e o token nunca vai para log nem para mensagem de erro. */
export function realSender(token: string): TelegramSender {
  return async (chatId, text) => {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`telegram ${res.status}`);
  };
}

const HELP = [
  'Oi! Eu anoto seus ganhos e gastos sem você abrir o app.',
  '',
  'Exemplos:',
  '• gastei 35,90 no mercado',
  '• paguei 40 uber ontem',
  '• recebi 250 aula da Marina',
  '• 12 padaria (sem verbo, conta como gasto)',
  '',
  'Outros comandos:',
  '• saldo: quanto você tem agora',
  '• resumo: o que entrou e saiu neste mês',
  '• desfazer: apaga o último que eu anotei',
].join('\n');

/** Categoria cujo nome aparece no texto. Prefere a subcategoria e o nome mais longo. */
async function guessCategory(tx: Tx, description: string, sign: 1 | -1): Promise<string | null> {
  const text = normalizeText(description);
  if (!text) return null;
  const all = await tx.select().from(categories).where(eq(categories.kind, sign === 1 ? 'income' : 'expense'));
  let best: { id: string; score: number } | null = null;
  for (const c of all) {
    const n = normalizeText(c.name);
    if (n.length >= 3 && text.includes(n)) {
      const score = n.length + (c.parentId ? 100 : 0);
      if (!best || score > best.score) best = { id: c.id, score };
    }
  }
  return best?.id ?? null;
}

export async function telegramRoutes(app: FastifyInstance, opts: { sender?: TelegramSender; part: 'app' | 'webhook' }) {
  const { withUser, db } = app.database;
  const cfg = app.config;
  const enabled = Boolean(cfg.TELEGRAM_BOT_TOKEN && cfg.TELEGRAM_WEBHOOK_SECRET);
  const send = opts.sender ?? (cfg.TELEGRAM_BOT_TOKEN ? realSender(cfg.TELEGRAM_BOT_TOKEN) : undefined);

  // ------------------------------------------------------------------ do app (com sessão)
  // Estas rotas são registradas dentro do escopo autenticado (veja app.ts).

  if (opts.part === 'app') {
  app.get('/api/telegram', async (req) =>
    withUser(req.userId, async (tx) => {
      const [l] = await tx.select({ at: telegramLinks.linkedAt }).from(telegramLinks);
      return {
        available: enabled,
        linked: Boolean(l),
        linkedAt: l?.at ?? null,
        botUsername: cfg.TELEGRAM_BOT_USERNAME ?? null,
        message: !enabled
          ? 'O bot do Telegram ainda não foi ligado neste servidor.'
          : l
            ? 'Telegram conectado. Mande uma mensagem como "gastei 35 mercado".'
            : 'Conecte o Telegram para anotar gastos e ganhos por mensagem.',
      };
    }),
  );

  /** Código de uso único, válido por 10 minutos. Só o hash fica guardado. */
  app.post('/api/telegram/link-code', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!enabled) return reply.code(409).send({ error: 'telegram_off' });
    const code = newCode();
    await withUser(req.userId, async (tx) => {
      const values = { userId: req.userId, codeHash: sha(code), expiresAt: new Date(Date.now() + 10 * 60_000) };
      await tx.insert(telegramLinkCodes).values(values).onConflictDoUpdate({ target: telegramLinkCodes.userId, set: { codeHash: values.codeHash, expiresAt: values.expiresAt } });
    });
    return {
      code,
      expiresInMinutes: 10,
      botUsername: cfg.TELEGRAM_BOT_USERNAME ?? null,
      steps: [
        `Abra o Telegram e procure por @${cfg.TELEGRAM_BOT_USERNAME ?? 'o bot do app'}.`,
        'Toque em Iniciar.',
        `Envie este código: ${code}`,
        'Pronto. O código vale por 10 minutos e só funciona uma vez.',
      ],
    };
  });

  app.delete('/api/telegram', async (req, reply) => {
    await withUser(req.userId, async (tx) => {
      await tx.delete(telegramLinks);
      await tx.delete(telegramLinkCodes);
    });
    return reply.code(204).send();
  });

  return;
  }

  // ------------------------------------------------------------------ webhook (sem sessão)

  if (!enabled || !send) return;
  const secret = Buffer.from(cfg.TELEGRAM_WEBHOOK_SECRET!);

  app.post('/api/telegram/webhook', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const got = Buffer.from(String(req.headers['x-telegram-bot-api-secret-token'] ?? ''));
    if (got.length !== secret.length || !timingSafeEqual(got, secret)) return reply.code(404).send();

    const update = z
      .object({
        update_id: z.number().int(),
        message: z.object({ chat: z.object({ id: z.number().int(), type: z.string() }), text: z.string().max(2000).optional() }).optional(),
      })
      .safeParse(req.body);
    // Resposta 200 sempre: o Telegram reenvia o que recebe erro, e não queremos laço de reenvio.
    if (!update.success || !update.data.message?.text || update.data.message.chat.type !== 'private') return reply.send({ ok: true });
    const chatId = update.data.message.chat.id;
    const updateId = update.data.update_id;
    const say = async (text: string) => {
      try {
        await send(chatId, text);
      } catch (err) {
        req.log.warn({ err: (err as Error).message }, 'telegram send failed');
      }
    };

    try {
      const today = todayIn(cfg.TIMEZONE);
      const cmd = parseMessage(update.data.message.text, today);
      const userId = ((await db.execute(sql`select telegram_find_user(${chatId}) as id`)).rows[0] as { id: string | null } | undefined)?.id ?? null;

      if (cmd.type === 'link' && (!userId || !cmd.bare)) {
        const claimed = ((await db.execute(sql`select telegram_claim_code(${sha(cmd.code)}, ${chatId}) as id`)).rows[0] as { id: string | null } | undefined)?.id;
        await say(claimed ? 'Conectado! Agora é só me mandar mensagens como "gastei 35 mercado".\n\nDigite "ajuda" para ver tudo que eu faço.' : 'Esse código não é válido ou já venceu. Gere um novo no app, em Mais › Telegram.');
        return reply.send({ ok: true });
      }
      if (!userId) {
        await say('Ainda não conheço você. No app, abra Mais › Telegram, gere um código e envie aqui.');
        return reply.send({ ok: true });
      }
      if (cmd.type === 'help') {
        await say(HELP);
        return reply.send({ ok: true });
      }

      const text = await withUser(userId, async (tx): Promise<string> => {
        const [account] = await tx.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, userId)).for('update');
        if (!account || account.blockedAt) return 'Conta indisponível.';
        const [link] = await tx.select({ chatId: telegramLinks.chatId }).from(telegramLinks).where(eq(telegramLinks.userId, userId)).for('update');
        if (!link || String(link.chatId) !== String(chatId)) return 'Telegram desconectado.';
        if (cmd.type === 'balance') {
          return `Você tem ${brl(await balanceAsOf(tx, today))} agora.`;
        }
        if (cmd.type === 'summary') {
          const [r] = (
            await tx.execute(sql`select coalesce(sum(amount_cents) filter (where kind = 'income'), 0) as i, coalesce(sum(amount_cents) filter (where kind = 'expense'), 0) as o
              from transactions where occurred_on >= date_trunc('month', ${today}::date) and occurred_on <= ${today}::date`)
          ).rows as { i: string; o: string }[];
          return `Neste mês entrou ${brl(Number(r?.i ?? 0))} e saiu ${brl(Number(r?.o ?? 0))}.`;
        }
        if (cmd.type === 'undo') {
          const [last] = await tx
            .select({ id: transactions.id, amount: transactions.amountCents, description: transactions.description })
            .from(transactions)
            .where(and(like(transactions.externalId, 'tg:%'), sql`${transactions.createdAt} > now() - interval '24 hours'`))
            .orderBy(desc(transactions.createdAt))
            .limit(1);
          if (!last) return 'Não achei nada que eu tenha anotado nas últimas 24 horas.';
          await tx.delete(transactions).where(eq(transactions.id, last.id));
          return `Apaguei: ${last.description || 'lançamento'} (${brl(last.amount)}).`;
        }
        if (cmd.type !== 'entry') return 'Não entendi. Tente assim: "gastei 35 mercado" ou "recebi 250 aula". Digite "ajuda" para ver mais.';
        if (cmd.cents > 100_000_000) return 'Esse valor está muito alto. Confira e mande de novo.';

        const [previous] = await tx.select({ id: transactions.id }).from(transactions).where(eq(transactions.externalId, `tg:${updateId}`)).limit(1);
        if (previous) return 'Essa mensagem eu já anotei.';
        const walletId = await defaultWalletId(tx);
        if (!walletId) return 'Você ainda não tem uma conta cadastrada. Crie uma no app e tente de novo.';
        const [acc] = await tx.select({ id: wallets.id, name: wallets.name }).from(wallets).where(eq(wallets.id, walletId));
        const categoryId = await guessCategory(tx, cmd.description, cmd.sign);
        const inserted = await tx
          .insert(transactions)
          .values({
            userId,
            walletId,
            categoryId,
            kind: cmd.sign === 1 ? 'income' : 'expense',
            amountCents: cmd.cents,
            occurredOn: cmd.occurredOn,
            description: cmd.description.slice(0, 200),
            source: 'manual',
            externalId: `tg:${updateId}`,
          })
          .onConflictDoNothing()
          .returning({ id: transactions.id });
        if (inserted.length === 0) return 'Essa mensagem eu já anotei.';
        const [cat] = categoryId ? await tx.select({ name: categories.name }).from(categories).where(eq(categories.id, categoryId)) : [];
        return `${cmd.sign === 1 ? 'Ganho' : 'Gasto'} anotado: ${brl(cmd.cents)}${cmd.description ? ` — ${cmd.description}` : ''}\nConta: ${acc?.name ?? ''}${cat ? ` · Categoria: ${cat.name}` : ' · Sem categoria (você pode escolher no app)'}\nErrou? Mande "desfazer".`;
      });
      await say(text);
    } catch (err) {
      req.log.error({ err: (err as Error).message }, 'telegram webhook failed');
      await say('Tive um problema para anotar isso. Tente de novo em instantes.');
    }
    return reply.send({ ok: true });
  });
}
