import { z } from 'zod';
import { isValidDate } from './dates.js';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
  ) {
    super(code);
  }
}

export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use YYYY-MM');
export const dateSchema = z.string().refine(isValidDate, 'use uma data válida YYYY-MM-DD');
export const uuidSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'uuid inválido');

/** Teto de R$ 10 milhões por lançamento: evita lixo e estouro de somas. */
export const MAX_CENTS = 1_000_000_000;
export const centsSchema = z.number().int().min(0).max(MAX_CENTS);

export const idParams = z.object({ id: uuidSchema });

export function omitUser<T extends { userId: string }>(row: T): Omit<T, 'userId'> {
  const { userId: _userId, ...rest } = row;
  return rest;
}
