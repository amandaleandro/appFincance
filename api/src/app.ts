import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyError } from 'fastify';
import { sql } from 'drizzle-orm';
import { ZodError } from 'zod';
import { authRoutes, makeAuthHook, requireOwner, useOwnerData } from './auth/routes.js';
import type { Config } from './config.js';
import type { Database } from './db/client.js';
import { brandManifest, loadBrand } from './lib/brand.js';
import { HttpError } from './lib/http.js';
import { categoryRuleRoutes } from './routes/category-rules.js';
import { accountRoutes, ownLoginRoutes } from './routes/account.js';
import { budgetRoutes } from './routes/budget.js';
import { contractRoutes } from './routes/contracts.js';
import { goalRoutes } from './routes/goals.js';
import { importRoutes } from './routes/imports.js';
import { investmentRoutes } from './routes/investments.js';
import type { Sender } from './lib/push.js';
import { passwordRoutes } from './auth/password-routes.js';
import { pushRoutes } from './routes/push.js';
import { adminRoutes } from './routes/admin.js';
import { brandRoutes } from './routes/brand.js';
import { calendarPublicRoutes, calendarRoutes } from './routes/calendar.js';
import { walletAccountRoutes } from './routes/accounts.js';
import { v2Routes } from './routes/v2.js';
import { balanceRoutes } from './routes/balance.js';
import { duplicateRoutes } from './routes/duplicates.js';
import { noteRoutes } from './routes/notes.js';
import { recurringRoutes } from './routes/recurring.js';
import { reportRoutes } from './routes/reports.js';
import { settingsRoutes } from './routes/settings.js';
import { type TelegramSender, telegramRoutes } from './routes/telegram.js';
import { summaryRoutes } from './routes/summary.js';
import { inviteInfoRoutes, teamRoutes } from './routes/team.js';
import { transactionRoutes } from './routes/transactions.js';
import { registerMetrics } from './lib/metrics.js';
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
    // O webhook do Telegram vem do servidor deles, sem Origin; é protegido pelo segredo no cabeçalho.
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

  registerMetrics(app);

  app.get('/api/health', async () => {
    await database.db.execute(sql`select 1`);
    return { ok: true };
  });

  await app.register(authRoutes);
  await app.register(passwordRoutes);
  await app.register(inviteInfoRoutes);
  await app.register(brandRoutes);
  await app.register(calendarPublicRoutes);
  await app.register(telegramRoutes, { sender: telegramSender, part: 'webhook' });

  // Tudo abaixo exige sessão válida.
  await app.register(async (scope) => {
    scope.addHook('preHandler', makeAuthHook(app));

    // Da própria pessoa: req.userId é quem entrou.
    await scope.register(ownLoginRoutes);
    await scope.register(adminRoutes);

    // Só do dono da conta: equipe não liga aparelhos nem serviços que continuariam recebendo os dados depois de sair.
    await scope.register(async (owner) => {
      owner.addHook('preHandler', requireOwner);
      await owner.register(teamRoutes);
      await owner.register(calendarRoutes);
      await owner.register(pushRoutes, { sender: pushSender });
      await owner.register(telegramRoutes, { sender: telegramSender, part: 'app' });
    });

    // Dados financeiros: req.userId passa a ser o dono, também para quem é da equipe.
    await scope.register(async (data) => {
      data.addHook('preHandler', useOwnerData);
      await data.register(transactionRoutes);
      await data.register(v2Routes);
      await data.register(summaryRoutes);
      await data.register(contractRoutes);
      await data.register(importRoutes);
      await data.register(budgetRoutes);
      await data.register(goalRoutes);
      await data.register(investmentRoutes);
      await data.register(settingsRoutes);
      await data.register(accountRoutes);
      await data.register(reportRoutes);
      await data.register(noteRoutes);
      await data.register(duplicateRoutes);
      await data.register(recurringRoutes);
      await data.register(balanceRoutes);
      await data.register(walletAccountRoutes);
      await data.register(categoryRuleRoutes);
    });
  });

  if (webRoot && fs.existsSync(path.join(webRoot, 'index.html'))) {
    // Nome, cor e ícones do cliente entram no lugar dos arquivos do build.
    const { icons } = loadBrand(config);
    const manifestPath = path.join(webRoot, 'manifest.webmanifest');
    const manifest = fs.existsSync(manifestPath) ? brandManifest(fs.readFileSync(manifestPath, 'utf8'), config) : undefined;
    for (const [name, file] of icons) {
      app.get(`/${name}`, async (_req, reply) => reply.header('cache-control', 'no-cache').type(file.type).send(file.body));
    }
    if (manifest) {
      app.get('/manifest.webmanifest', async (_req, reply) => reply.header('cache-control', 'no-cache').type('application/manifest+json').send(manifest));
    }
    await app.register(fastifyStatic, {
      root: webRoot,
      wildcard: false,
      globIgnore: [...icons.keys(), ...(manifest ? ['manifest.webmanifest'] : [])],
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
