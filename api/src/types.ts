import type { Config } from './config.js';
import type { Database } from './db/client.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    database: Database;
  }
  interface FastifyRequest {
    /** Preenchido pelo hook de autenticação nas rotas privadas. */
    userId: string;
  }
}
