import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, keylen: number, opts: object) => Promise<Buffer>;

const N = 32768; // custo: ~32 MB e algumas dezenas de ms por tentativa
const R = 8;
const P = 1;
const KEYLEN = 32;
const OPTS = { N, r: R, p: P, maxmem: 64 * 1024 * 1024 };

export const MIN_LENGTH = 10;
export const MAX_LENGTH = 128;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password.normalize('NFKC'), salt, KEYLEN, OPTS);
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  });
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** Hash de mentira, para gastar o mesmo tempo quando o e-mail não existe (não revela quem tem conta). */
let dummy: Promise<string> | undefined;
export const dummyHash = () => (dummy ??= hashPassword('senha-que-ninguem-usa-' + randomBytes(8).toString('hex')));

const COMMON = new Set(
  `1234567890 12345678910 123456789012 qwertyuiop qwerty123456 senha12345 senha123456 minhasenha1 password123 passw0rd123 password12 abc1234567 1q2w3e4r5t 1qaz2wsx3edc 0123456789 9876543210 11111111111 00000000000 brasil2020 brasil2021 brasil2022 brasil2023 brasil2024 brasil2025 brasil2026 mudar12345 mudar123456 admin12345 administrador financas123 financeiro123 iloveyou123 corinthians flamengo123 palmeiras123 saopaulo123 gabriel1234 123456abcd abcdefghij`
    .split(/\s+/),
);

/** Devolve a razão da recusa, ou null se a senha é aceitável. */
export function passwordProblem(password: string, email: string): 'too_short' | 'too_long' | 'weak' | null {
  if (password.length < MIN_LENGTH) return 'too_short';
  if (password.length > MAX_LENGTH) return 'too_long';
  const low = password.toLowerCase();
  if (COMMON.has(low)) return 'weak';
  if (new Set(low).size < 4) return 'weak'; // "aaaaaaaaaa", "1212121212"
  const local = email.split('@')[0]?.toLowerCase() ?? '';
  if (local.length >= 4 && low.includes(local)) return 'weak';
  if (/^(?:0123456789|1234567890|abcdefghij|qwertyuiop)/.test(low)) return 'weak';
  return null;
}
