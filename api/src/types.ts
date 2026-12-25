import type { Config } from './config.js';
import type { Database } from './db/client.js';
import type { TeamRole } from './db/schema.js';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    database: Database;
  }
  interface FastifyRequest {
    /**
     * Preenchido pelo hook de autenticação nas rotas privadas. Nas rotas de dados (dentro de
     * `useOwnerData`) é o dono dos dados; nas de login e perfil é a própria pessoa.
     */
    userId: string;
    /** Sempre a pessoa que entrou, também quando ela é da equipe de outra conta. */
    actorId: string;
    /** Dono dos dados que a pessoa enxerga: ela mesma ou quem a convidou. */
    ownerId: string;
    role: 'owner' | TeamRole;
  }
}
