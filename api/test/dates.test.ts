import { describe, expect, it } from 'vitest';
import { addMonths, dueDate, isValidDate, monthBounds, splitEqual, todayIn } from '../src/lib/dates.js';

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

describe('parcelas', () => {
  it('addMonths preserva o dia e ajusta o fim do mês', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-01-31', 2)).toBe('2026-03-31');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 2)).toBe('2027-01-15');
    expect(addMonths('2026-12-10', 13)).toBe('2028-01-10');
  });

  it('splitEqual soma exatamente o total', () => {
    expect(splitEqual(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitEqual(900, 3)).toEqual([300, 300, 300]);
    for (const [total, n] of [[1, 1], [99999, 7], [1000000, 60]] as const) {
      expect(splitEqual(total, n).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });
});
