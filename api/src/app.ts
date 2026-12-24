import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { authRoutes, makeAuthHook } from './auth/routes.js';
import type { Config } from './config.js';
import type { Database } from './db/client.js';
import { HttpError } from './lib/http.js';
import { categoryRuleRoutes } from './routes/category-rules.js';
import { accountRoutes } from './routes/account.js';
import { budgetRoutes } from './routes/budget.js';
import { contractRoutes } from './routes/contracts.js';
import { goalRoutes } from './routes/goals.js';
import { importRoutes } from './routes/imports.js';
import { investmentRoutes } from './routes/investments.js';
import type { Sender } from './lib/push.js';
import { passwordRoutes } from './auth/password-routes.js';
import { pushRoutes } from './routes/push.js';
import { calendarPublicRoutes, calendarRoutes } from './routes/calendar.js';
import { walletAccountRoutes } from './routes/accounts.js';
import { v2Routes } from './routes/v2.js';
import { v2PlanRoutes } from './routes/v2-plan.js';
import { v2BillRoutes } from './routes/v2-bills.js';
import { v2ImportRoutes } from './routes/v2-imports.js';
import { telegramRoutes, type TelegramSender } from './routes/telegram.js';
import { balanceRoutes } from './routes/balance.js';
import { duplicateRoutes } from './routes/duplicates.js';
import { noteRoutes } from './routes/notes.js';
import { recurringRoutes } from './routes/recurring.js';
import { reportRoutes } from './routes/reports.js';
import { settingsRoutes } from './routes/settings.js';
import { summaryRoutes } from './routes/summary.js';
import { transactionRoutes } from './routes/transactions.js';
import './types.js';

export interface BuildOptions {
  config: Config;
  database: Database;
  /** Pasta do build do frontend (web/dist). Se existir, é servida na mesma origem. */
  webRoot?: string;
  /** Só para testes: troca o envio real de notificações. */
  pushSender?: Sender;
  /** Só para testes: troca o envio real de mensagens do Telegram. */
  telegramSender?: TelegramSender;
}

const PG_ERRORS: Record<string, [number, string]> = {
  '23505': [409, 'already_exists'],
  '23503': [422, 'invalid_reference'],
  '23514': [422, 'constraint_violation'],
};

export async function buildApp({ config, database, webRoot, pushSender, telegramSender }: BuildOptions) {
  const isProd = config.NODE_ENV === 'production';
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization'] },
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 100 * 1024,
  });
  app.decorate('config', config);
  app.decorate('database', database);

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        // Em http://localhost o upgrade para https quebraria o carregamento dos arquivos.
        upgradeInsecureRequests: isProd ? [] : null,
      },
    },
    hsts: isProd ? { maxAge: 15_552_000, includeSubDomains: true } : false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
  });
  await app.register(cookie);
  await app.register(rateLimit, { global: true, max: config.RATE_LIMIT_MAX, timeWindow: '1 minute' });

  // Defesa extra contra CSRF (além de SameSite=Strict): mutações só da nossa origem.
  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    // O webhook do Telegram vem do servidor deles, sem cookie: quem protege é o segredo do cabeçalho.
    if (req.url === '/api/telegram/webhook') return;
    if (req.headers.origin !== config.ORIGIN) return reply.code(403).send({ error: 'origin_not_allowed' });
  });

  // Respostas da API nunca ficam em cache (dados financeiros).
  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
  });

  app.setErrorHandler((err: FastifyError | Error, req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'validation',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.code });
    const pgCode = (err as { code?: string; cause?: { code?: string } }).cause?.code ?? (err as { code?: string }).code;
    const mapped = pgCode ? PG_ERRORS[pgCode] : undefined;
    if (mapped) return reply.code(mapped[0]).send({ error: mapped[1] });
    const status = (err as FastifyError).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: 'bad_request' });
    req.log.error({ err }, 'erro não tratado');
    return reply.code(500).send({ error: 'internal' });
  });

  app.get('/api/health', async () => {
    await database.db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(authRoutes);
  await app.register(passwordRoutes);
  await app.register(calendarPublicRoutes);
  await app.register(telegramRoutes, { sender: telegramSender, part: 'webhook' });

  // Tudo abaixo exige sessão válida.
  await app.register(async (scope) => {
    scope.addHook('preHandler', makeAuthHook(app));
    await scope.register(transactionRoutes);
    await scope.register(v2Routes);
    await scope.register(v2PlanRoutes);
    await scope.register(v2BillRoutes);
    await scope.register(v2ImportRoutes);
    await scope.register(telegramRoutes, { sender: telegramSender, part: 'app' });
    await scope.register(summaryRoutes);
    await scope.register(contractRoutes);
    await scope.register(importRoutes);
    await scope.register(budgetRoutes);
    await scope.register(goalRoutes);
    await scope.register(investmentRoutes);
    await scope.register(settingsRoutes);
    await scope.register(accountRoutes);
    await scope.register(reportRoutes);
    await scope.register(noteRoutes);
    await scope.register(duplicateRoutes);
    await scope.register(recurringRoutes);
    await scope.register(balanceRoutes);
    await scope.register(walletAccountRoutes);
    await scope.register(calendarRoutes);
    await scope.register(pushRoutes, { sender: pushSender });
    await scope.register(categoryRuleRoutes);
  });

  if (webRoot && fs.existsSync(path.join(webRoot, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      setHeaders: (reply, filePath) => {
        const base = path.basename(filePath);
        const volatile = base === 'index.html' || base === 'sw.js' || base === 'manifest.webmanifest';
        reply.header('cache-control', volatile ? 'no-cache' : 'public, max-age=31536000, immutable');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === 'GET' && !req.url.startsWith('/api/')) return reply.sendFile('index.html');
      return reply.code(404).send({ error: 'not_found' });
    });
  }

  return app;
}
