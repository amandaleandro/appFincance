import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';

type Rgb = [number, number, number];

const parse = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (c: Rgb) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v + (b[i]! - v) * t) as Rgb;

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const LIGHT_CARD: Rgb = WHITE;
const DARK_CARD = parse('#192520');

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(parse(a)), luminance(parse(b))].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Aproxima `color` de `toward` só até ficar legível (contraste 4,5) sobre todos os fundos. */
function legible(color: Rgb, toward: Rgb, backgrounds: (c: Rgb) => Rgb[]): Rgb {
  for (let t = 0; t < 1; t += 0.02) {
    const c = parse(toHex(mix(color, toward, t)));
    if (backgrounds(c).every((bg) => contrast(toHex(c), toHex(bg)) >= 4.6)) return c;
  }
  return toward;
}

const softLight = (c: Rgb) => mix(WHITE, c, 0.1);
const softDark = (c: Rgb) => mix(DARK_CARD, c, 0.15);

/** Tons do tema claro e do noturno a partir de uma cor só, sempre com texto legível. */
export function palette(hex: string) {
  const base = parse(hex);
  const light = legible(base, BLACK, (c) => [LIGHT_CARD, softLight(c)]);
  const dark = legible(base, WHITE, (c) => [DARK_CARD, softDark(c)]);
  return {
    light: { brand: toHex(light), ink: '#ffffff', soft: toHex(softLight(light)) },
    dark: { brand: toHex(dark), ink: toHex(mix(dark, BLACK, 0.85)), soft: toHex(softDark(dark)) },
    hero: { from: toHex(mix(light, BLACK, 0.4)), to: toHex(light) },
  };
}

/** Folha de estilo da marca. Vai como arquivo porque a CSP não aceita estilo inline. Sem cor definida, sai vazia. */
export function brandCss(color: string | undefined): string {
  if (!color) return '';
  const p = palette(color);
  const vars = (t: { brand: string; ink: string; soft: string }) => `--brand:${t.brand};--brand-ink:${t.ink};--brand-soft:${t.soft};`;
  // "html:root" vence o ":root" do CSS do app, qualquer que seja a ordem de carregamento
  return [
    `html:root{${vars(p.light)}--hero-from:${p.hero.from};--hero-to:${p.hero.to};}`,
    `@media (prefers-color-scheme:dark){html:root:not([data-theme='light']){${vars(p.dark)}}}`,
    `html:root[data-theme='dark']{${vars(p.dark)}}`,
    '',
  ].join('\n');
}

const TYPES: Record<string, string> = { '.svg': 'image/svg+xml', '.png': 'image/png' };
/** Ícones que o cliente pode trocar, com o mesmo nome dos originais do app. */
const ICONS = ['favicon.svg', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-512-maskable.png'];

export interface BrandFile {
  body: Buffer;
  type: string;
}

export function loadBrand(config: Config) {
  const read = (name: string): BrandFile | undefined => {
    if (!config.BRAND_DIR) return undefined;
    const file = path.join(config.BRAND_DIR, name);
    return fs.existsSync(file) ? { body: fs.readFileSync(file), type: TYPES[path.extname(name)]! } : undefined;
  };
  const icons = new Map<string, BrandFile>();
  for (const name of ICONS) {
    const f = read(name);
    if (f) icons.set(name, f);
  }
  const logo = read('logo.svg') ?? read('logo.png');
  return {
    css: brandCss(config.BRAND_COLOR),
    logo,
    icons,
    info: { name: config.BRAND_NAME ?? null, profile: config.APP_PROFILE, logo: Boolean(logo) },
  };
}

/** Manifesto do app instalado (nome, cor), a partir do que foi gerado no build. */
export function brandManifest(original: string, config: Config): string {
  const m = JSON.parse(original) as Record<string, unknown>;
  if (config.BRAND_NAME) Object.assign(m, { name: config.BRAND_NAME, short_name: config.BRAND_NAME });
  if (config.APP_PROFILE === 'business') m.description = 'Contas a pagar e a receber, vencimentos e relatórios da empresa.';
  if (config.BRAND_COLOR) m.theme_color = palette(config.BRAND_COLOR).light.brand;
  return JSON.stringify(m);
}
