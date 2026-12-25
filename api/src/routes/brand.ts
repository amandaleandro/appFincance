import type { FastifyInstance } from 'fastify';
import { loadBrand } from '../lib/brand.js';

/** Marca do cliente. Pública, porque a tela de entrada já usa. */
export async function brandRoutes(app: FastifyInstance) {
  const brand = loadBrand(app.config);
  app.get('/api/brand', async () => brand.info);
  app.get('/api/brand.css', async (_req, reply) => reply.type('text/css; charset=utf-8').send(brand.css));
  app.get('/api/brand/logo', async (_req, reply) => {
    if (!brand.logo) return reply.code(404).send({ error: 'not_found' });
    return reply.type(brand.logo.type).send(brand.logo.body);
  });
}
