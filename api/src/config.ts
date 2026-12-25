import { z } from 'zod';

const flag = (fallback: string) =>
  z
    .string()
    .default(fallback)
    .transform((v) => v === 'true');

/** 'business' troca as categorias iniciais e os textos do app para uso numa empresa. */
const profileSchema = z.enum(['personal', 'business']);
export type Profile = z.infer<typeof profileSchema>;

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  // Conexão do runtime: usuário `app_runtime`, sem superuser e sem BYPASSRLS.
  DATABASE_URL: z.string().min(1),

  // WebAuthn. RP_ID é o domínio (sem https://); ORIGIN é a origem completa, sem barra final.
  RP_ID: z.string().min(1).default('localhost'),
  /** Nome mostrado no Face ID/digital. Sem ele, usa BRAND_NAME. */
  RP_NAME: z.string().min(1).optional(),
  ORIGIN: z
    .string()
    .regex(/^https?:\/\/[^/]+$/, 'ORIGIN deve ser uma origem sem barra final')
    .default('http://localhost:3000'),

  // Marca do cliente (docs/MARCA.md). Vazio = visual padrão do app.
  APP_PROFILE: profileSchema.default('personal'),
  BRAND_NAME: z.string().trim().min(1).max(40).optional(),
  BRAND_COLOR: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'BRAND_COLOR deve ser como #0b6b4f').optional(),
  /** Pasta com logo.svg (ou logo.png) e os ícones do cliente. */
  BRAND_DIR: z.string().min(1).optional(),

  // O primeiro usuário sempre pode se cadastrar. Depois disso, só com ALLOW_REGISTRATION=true.
  ALLOW_REGISTRATION: flag('false'),
  TRUST_PROXY: flag('false'),

  SESSION_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  /** Liga o /metrics. Mínimo de 24 caracteres; sem isso a rota nem existe. */
  METRICS_TOKEN: z.string().regex(/^[A-Za-z0-9_-]{24,256}$/).optional(),
  TELEGRAM_BOT_TOKEN: z.string().min(20).optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().regex(/^[A-Za-z0-9_-]{16,256}$/).optional(),
  TELEGRAM_BOT_USERNAME: z.string().regex(/^[A-Za-z0-9_]{5,32}$/).optional(),
  TIMEZONE: z.string().default('America/Sao_Paulo'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_AUTH_MAX: z.coerce.number().int().min(1).default(10),
});

export type Config = Omit<z.infer<typeof schema>, 'RP_NAME'> & { RP_NAME: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // Variável vazia (docker compose repassa "" quando não definida) conta como não definida.
  const clean = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.parse(clean);
  const config: Config = { ...parsed, RP_NAME: parsed.RP_NAME ?? parsed.BRAND_NAME ?? 'Finanças' };
  if (config.NODE_ENV === 'production' && !config.ORIGIN.startsWith('https://')) {
    throw new Error('Em produção, ORIGIN precisa ser https://');
  }
  return config;
}
