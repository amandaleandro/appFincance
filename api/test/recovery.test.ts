import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateCode, hashCode, isWellFormed, normalizeCode } from '../src/auth/recovery.js';
import { setup } from './helpers.js';

type Ctx = Awaited<ReturnType<typeof setup>>;
let ctx: Ctx;

beforeAll(async () => {
  ctx = await setup();
});
afterAll(async () => {
  await ctx.close();
});

const generate = async (cookie: string) => (await ctx.call('POST', '/api/auth/recovery-codes', { cookie })).json.codes as string[];
const recover = (email: string, code: string, origin?: string | null) =>
  ctx.call('POST', '/api/auth/recovery/login', { body: { email, code }, origin });
const sessionCookie = (headers: Record<string, unknown>) => {
  const raw = headers['set-cookie'];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first).split(';')[0]!;
};

describe('códigos (funções)', () => {
  it('têm o formato esperado, sem símbolos ambíguos, e não se repetem', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i++) {
      const c = generateCode();
      expect(c).toMatch(/^[2-9A-HJ-NP-Z]{5}(-[2-9A-HJ-NP-Z]{5}){3}$/);
      seen.add(c);
    }
    expect(seen.size).toBe(2000);
  });
  it('aceitam o que ela digitar: minúsculas, espaços e sem hífen', () => {
    const c = generateCode();
    expect(hashCode(c.toLowerCase().replace(/-/g, ' '))).toBe(hashCode(c));
    expect(normalizeCode(' ab-cd ')).toBe('ABCD');
    expect(isWellFormed(c)).toBe(true);
    expect(isWellFormed('ABC')).toBe(false);
    expect(isWellFormed('0'.repeat(20))).toBe(false); // 0 não existe no alfabeto
  });
});

describe('recuperação de acesso', () => {
  it('gera 10 códigos, guarda só o hash e a entrada funciona uma única vez', async () => {
    const u = await ctx.newUser('rec1@example.com');
    const codes = await generate(u.cookie);
    expect(new Set(codes).size).toBe(10);

    const stored = (await ctx.owner.query('select code_hash from recovery_codes where user_id = $1', [u.id])).rows.map(
      (r) => r.code_hash as string,
    );
    expect(stored).toHaveLength(10);
    for (const c of codes) {
      expect(stored).not.toContain(c);
      expect(stored).not.toContain(normalizeCode(c));
      expect(stored).toContain(hashCode(c));
    }

    const ok = await recover('rec1@example.com', codes[0]!);
    expect(ok.status).toBe(200);
    const me = await ctx.call('GET', '/api/me', { cookie: sessionCookie(ok.headers) });
    expect(me.status).toBe(200);
    expect(me.json.user.email).toBe('rec1@example.com');

    const again = await recover('rec1@example.com', codes[0]!);
    expect(again.status).toBe(401);
    expect((await ctx.call('GET', '/api/auth/recovery-codes', { cookie: u.cookie })).json.remaining).toBe(9);
  });

  it('aceita o código em minúsculas e sem hífen, com e-mail em caixa diferente', async () => {
    const u = await ctx.newUser('rec2@example.com');
    const [code] = await generate(u.cookie);
    const res = await recover('REC2@Example.com', code!.toLowerCase().replace(/-/g, ''));
    expect(res.status).toBe(200);
  });

  it('erra igual para e-mail inexistente, código errado e código de outra pessoa', async () => {
    const a = await ctx.newUser('rec3a@example.com');
    const b = await ctx.newUser('rec3b@example.com');
    const [codeA] = await generate(a.cookie);
    const [codeB] = await generate(b.cookie);
    const results = await Promise.all([
      recover('ninguem@example.com', codeA!),
      recover('rec3a@example.com', generateCode()),
      recover('rec3a@example.com', codeB!), // código válido, mas de outro usuário
      recover('rec3a@example.com', 'lixo'),
    ]);
    for (const r of results) {
      expect(r.status).toBe(401);
      expect(r.json).toEqual({ error: 'invalid_credentials' });
      expect(r.headers['set-cookie']).toBeUndefined();
    }
    // o código do B continua valendo para o B
    expect((await recover('rec3b@example.com', codeB!)).status).toBe(200);
  });

  it('gerar de novo invalida o conjunto anterior', async () => {
    const u = await ctx.newUser('rec4@example.com');
    const [old] = await generate(u.cookie);
    const fresh = await generate(u.cookie);
    expect((await recover('rec4@example.com', old!)).status).toBe(401);
    expect((await recover('rec4@example.com', fresh[0]!)).status).toBe(200);
  });

  it('exige sessão para gerar e Origin para entrar', async () => {
    const u = await ctx.newUser('rec5@example.com');
    expect((await ctx.call('POST', '/api/auth/recovery-codes')).status).toBe(401);
    expect((await ctx.call('GET', '/api/auth/recovery-codes')).status).toBe(401);
    const [code] = await generate(u.cookie);
    expect((await recover('rec5@example.com', code!, null)).status).toBe(403);
    expect((await recover('rec5@example.com', code!, 'https://evil.example')).status).toBe(403);
    expect((await recover('rec5@example.com', code!)).status).toBe(200); // o código não foi gasto nas recusas
  });

  it('valida o corpo', async () => {
    expect((await ctx.call('POST', '/api/auth/recovery/login', { body: { email: 'x', code: 'y' } })).status).toBe(400);
    expect((await ctx.call('POST', '/api/auth/recovery/login', { body: {} })).status).toBe(400);
  });
});
