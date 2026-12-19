import { createHash, randomInt } from 'node:crypto';

// 32 símbolos sem 0, 1, I e O (não se confundem ao ler ou digitar). 20 símbolos = 100 bits.
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const LENGTH = 20;
export const CODE_COUNT = 10;

/** Código novo, em 4 grupos de 5 (XXXXX-XXXXX-XXXXX-XXXXX). */
export function generateCode(): string {
  let raw = '';
  for (let i = 0; i < LENGTH; i++) raw += ALPHABET[randomInt(ALPHABET.length)];
  return raw.match(/.{5}/g)!.join('-');
}

/** Tira espaços, hifens e caixa: aceita o que ela digitar ou colar. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashCode(input: string): string {
  return createHash('sha256').update(normalizeCode(input)).digest('hex');
}

export const isWellFormed = (input: string) => new RegExp(`^[${ALPHABET}]{${LENGTH}}$`).test(normalizeCode(input));
