import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { collectDefaultMetrics, Gauge, Histogram, Registry, Counter } from 'prom-client';
import { sql } from 'drizzle-orm';

/**
 * Métricas para o Prometheus. Só números operacionais: nada de valores, nomes, e-mails ou categorias.
 * O rótulo "route" é o padrão da rota (/api/transactions/:id), nunca o endereço real com ids.
 */
export function registerMetrics(app: FastifyInstance) {
  const token = app.config.METRICS_TOKEN;
  if (!token) return;
  const expected = Buffer.from(token);

  const registry = new Registry();
  collectDefaultMetrics({ register: registry, prefix: 'appfin_' });

  const requests = new Counter({ name: 'appfin_http_requests_total', help: 'Requisições HTTP', labelNames: ['method', 'route', 'status'] as const, registers: [registry] });
  const duration = new Histogram({
    name: 'appfin_http_request_duration_seconds',
    help: 'Tempo de resposta',
    labelNames: ['method', 'route'] as const,
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5],
    registers: [registry],
  });
  let pendingProbe: Promise<unknown> | undefined;
  new Gauge({
    name: 'appfin_db_up',
    help: '1 se o app consegue falar com o banco',
    registers: [registry],
    async collect() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        pendingProbe ??= Promise.resolve(app.database.db.execute(sql`select 1`)).finally(() => { pendingProbe = undefined; });
        await Promise.race([pendingProbe, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), 2000); })]);
        this.set(1);
      } catch {
        this.set(0);
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  });
  new Gauge({ name: 'appfin_telegram_enabled', help: '1 se o bot do Telegram está ligado', registers: [registry], collect() { this.set(app.config.TELEGRAM_BOT_TOKEN && app.config.TELEGRAM_WEBHOOK_SECRET ? 1 : 0); } });

  app.addHook('onResponse', async (req, reply) => {
    const route = req.routeOptions?.url ?? 'nao_encontrada';
    if (route === '/metrics') return;
    requests.inc({ method: req.method, route, status: String(reply.statusCode) });
    duration.observe({ method: req.method, route }, reply.elapsedTime / 1000);
  });

  app.get('/metrics', { config: { rateLimit: false } }, async (req, reply) => {
    const header = String(req.headers.authorization ?? '');
    const got = Buffer.from(header.startsWith('Bearer ') ? header.slice(7) : '');
    if (got.length !== expected.length || !timingSafeEqual(got, expected)) return reply.code(404).send();
    return reply.header('content-type', registry.contentType).send(await registry.metrics());
  });
}
