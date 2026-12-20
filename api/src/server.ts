import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { loadVapid, makeSender, runReminders } from './lib/push.js';

const config = loadConfig();
const database = createDb(config.DATABASE_URL);
const here = path.dirname(fileURLToPath(import.meta.url));
const app = await buildApp({ config, database, webRoot: path.resolve(here, '../../web/dist') });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'encerrando');
  await app.close();
  await database.pool.end();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });

// Lembretes de vencimento: confere a cada 15 minutos (só avisa depois das 9h e uma vez por dia).
const send = makeSender(await loadVapid(database), config.ORIGIN);
const tick = () =>
  runReminders(database, { timezone: config.TIMEZONE, send, log: app.log }).catch((err) => app.log.error({ err }, 'lembretes falharam'));
const timer = setInterval(() => void tick(), 15 * 60 * 1000);
timer.unref();
setTimeout(() => void tick(), 60 * 1000).unref();
