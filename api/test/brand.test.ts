import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { brandCss, contrast, palette } from '../src/lib/brand.js';
import { ensureDefaultCategories } from '../src/auth/seed.js';
import { suggestCategory } from '../src/lib/categorize.js';
import { setup } from './helpers.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');
let dir: string;
let ctx: Awaited<ReturnType<typeof setup>>;
let site: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'marca-'));
  const brand = path.join(dir, 'marca');
  const web = path.join(dir, 'web');
  fs.mkdirSync(brand);
  fs.mkdirSync(web);
  fs.writeFileSync(path.join(brand, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  fs.writeFileSync(path.join(brand, 'icon-192.png'), PNG);
  fs.writeFileSync(path.join(web, 'index.html'), '<!doctype html>');
  fs.writeFileSync(path.join(web, 'icon-192.png'), 'original');
  fs.writeFileSync(path.join(web, 'icon-512.png'), 'original');
  fs.writeFileSync(path.join(web, 'manifest.webmanifest'), JSON.stringify({ name: 'Finanças', short_name: 'Finanças', theme_color: '#0b6b4f', start_url: '/' }));
  ctx = await setup({ BRAND_NAME: 'Padaria Aurora', BRAND_COLOR: '#f2c200', BRAND_DIR: brand, APP_PROFILE: 'business' });
  site = await buildApp({ config: ctx.config, database: ctx.database, webRoot: web });
});
afterAll(async () => {
  await site.close();
  await ctx.close();
  fs.rmSync(dir, { recursive: true });
});

describe('marca do cliente', () => {
  it('qualquer cor vira um tema com texto legível', () => {
    for (const c of ['#f2c200', '#ffffff', '#000000', '#0052ff', '#e0364b', '#7fffd4', '#808080']) {
      const p = palette(c);
      for (const [a, b] of [
        [p.light.brand, '#ffffff'], [p.light.brand, p.light.soft], [p.light.ink, p.light.brand],
        [p.dark.brand, '#192520'], [p.dark.brand, p.dark.soft], [p.dark.ink, p.dark.brand],
        ['#ffffff', p.hero.from], ['#ffffff', p.hero.to],
      ] as const) expect(contrast(a, b), `${c}: ${a} em ${b}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(palette('#0052ff').light.brand).toBe('#0052ff'); // cor que já é legível não muda
    expect(brandCss(undefined)).toBe('');
  });

  it('a tela de entrada recebe nome, cor e logo sem login', async () => {
    expect((await ctx.call('GET', '/api/brand')).json).toEqual({ name: 'Padaria Aurora', profile: 'business', logo: true });
    const css = await ctx.call('GET', '/api/brand.css');
    expect(css.headers['content-type']).toContain('text/css');
    expect(css.body).toContain(palette('#f2c200').light.brand);
    expect((await ctx.call('GET', '/api/brand/logo')).headers['content-type']).toBe('image/svg+xml');
  });

  it('o app instalado usa o nome e os ícones do cliente, e mantém os que faltarem', async () => {
    const get = (url: string) => site.inject({ method: 'GET', url });
    expect((await get('/manifest.webmanifest')).json()).toMatchObject({ name: 'Padaria Aurora', short_name: 'Padaria Aurora', start_url: '/' });
    expect((await get('/icon-192.png')).rawPayload).toEqual(PNG);
    expect((await get('/icon-512.png')).body).toBe('original');
    expect((await get('/')).body).toBe('<!doctype html>');
  });

  it('empresa começa com categorias de empresa', async () => {
    const u = await ctx.newUser('empresa@example.com');
    const names = (await ctx.call('GET', '/api/categories', { cookie: u.cookie })).json.items.map((c: { name: string }) => c.name);
    expect(names).toEqual(expect.arrayContaining(['Vendas', 'Fornecedores e estoque', 'Salários e encargos', 'Retirada dos sócios']));
    for (const n of ['Lazer', 'Alimentação', 'Saúde']) expect(names).not.toContain(n);
    expect((await ctx.call('GET', '/api/accounts', { cookie: u.cookie })).json.items.map((a: { name: string }) => a.name)).toEqual(['Conta principal']);
    const rows = await ctx.call('POST', '/api/notes/preview', { cookie: u.cookie, body: { text: 'gastos\n10/12 DAS simples nacional 80,00' } });
    expect(rows.status).toBe(200);
    expect(suggestCategory('PAGTO DAS SIMPLES NACIONAL', 'expense', 'business')).toEqual(['Impostos e taxas', 'Impostos']);
    for (const memo of ['DAS 12/2026', 'Guia do DAS', 'das mei', 'PAGAMENTO DAS 12/2026', 'Pagto DAS 122026']) expect(suggestCategory(memo, 'expense', 'business')).toEqual(['Impostos e taxas', 'Impostos']);
    expect(suggestCategory('Pagamento das compras de dezembro', 'expense', 'business')).toBeNull();
    expect(suggestCategory('Aulas das 14 às 16', 'expense', 'business')).toBeNull();
    expect(suggestCategory('Pro-labore dezembro', 'expense', 'business')).toEqual(['Retirada dos sócios', '']);
  });

  it('conta que era pessoal recebe as categorias de empresa sem repetir nome', async () => {
    const u = await ctx.newUser('mudou@example.com');
    await ctx.owner.query('delete from categories where user_id = $1', [u.id]);
    await ctx.database.withUser(u.id, (tx) => ensureDefaultCategories(tx, u.id, 'personal'));
    const both = await Promise.all([1, 2].map(() => ctx.call('POST', '/api/categories/defaults', { cookie: u.cookie })));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    const names = (await ctx.call('GET', '/api/categories', { cookie: u.cookie })).json.items.map((c: { name: string }) => c.name);
    expect(names).toContain('Salários e encargos');
    expect(names.filter((n: string) => n === 'Impostos')).toHaveLength(1);
  });

  it('sem configuração, nada muda; cor inválida impede o app de subir', () => {
    const base = { DATABASE_URL: 'postgres://x', ORIGIN: 'http://localhost:3000' };
    expect(loadConfig(base)).toMatchObject({ RP_NAME: 'Finanças', APP_PROFILE: 'personal' });
    expect(ctx.config.RP_NAME).toBe('Padaria Aurora');
    expect(() => loadConfig({ ...base, BRAND_COLOR: 'red;}' })).toThrow();
  });
});
