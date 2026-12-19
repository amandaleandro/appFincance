import { describe, expect, it } from 'vitest';
import { dueDate, isValidDate, monthBounds, todayIn } from '../src/lib/dates.js';

describe('datas', () => {
  it('limites do mês, inclusive virada de ano', () => {
    expect(monthBounds('2026-12')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect(monthBounds('2026-02')).toEqual({ from: '2026-02-01', to: '2026-03-01' });
  });

  it('vencimento com zero à esquerda', () => {
    expect(dueDate('2026-12', 5)).toBe('2026-12-05');
    expect(dueDate('2026-12', 28)).toBe('2026-12-28');
  });

  it('valida datas reais', () => {
    expect(isValidDate('2026-02-28')).toBe(true);
    expect(isValidDate('2026-02-30')).toBe(false);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('26-01-01')).toBe(false);
  });

  it('hoje respeita o fuso (23h30 em São Paulo ainda é o mesmo dia)', () => {
    const instant = new Date('2026-12-20T02:30:00Z'); // 23:30 de 19/12 em São Paulo
    expect(todayIn('America/Sao_Paulo', instant)).toBe('2026-12-19');
    expect(todayIn('UTC', instant)).toBe('2026-12-20');
  });
});
