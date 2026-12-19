import { describe, expect, it } from 'vitest';
import { dailyBudget, daysLeftInMonth, monthlyNeeded, monthsLeft } from '../src/lib/planning.js';

describe('posso gastar hoje', () => {
  it('conta os dias que faltam, hoje incluso', () => {
    expect(daysLeftInMonth('2026-12-19')).toBe(13);
    expect(daysLeftInMonth('2026-12-31')).toBe(1);
    expect(daysLeftInMonth('2026-02-01')).toBe(28);
    expect(daysLeftInMonth('2028-02-01')).toBe(29);
  });

  it('divide o que sobra pelos dias restantes', () => {
    const d = dailyBudget({
      totalLimitCents: 300000,
      spentMonthCents: 120000,
      spentBeforeTodayCents: 90000,
      spentTodayCents: 30000,
      today: '2026-12-19',
    });
    expect(d.daysLeft).toBe(13);
    expect(d.allowanceCents).toBe(Math.floor(210000 / 13));
    expect(d.availableTodayCents).toBe(d.allowanceCents - 30000);
    expect(d.remainingCents).toBe(180000);
  });

  it('não dá cota negativa quando já estourou, e mostra quanto passou hoje', () => {
    const d = dailyBudget({
      totalLimitCents: 100000,
      spentMonthCents: 130000,
      spentBeforeTodayCents: 120000,
      spentTodayCents: 10000,
      today: '2026-12-10',
    });
    expect(d.allowanceCents).toBe(0);
    expect(d.availableTodayCents).toBe(-10000);
    expect(d.remainingCents).toBe(-30000);
  });
});

describe('metas', () => {
  it('meses restantes incluem o atual', () => {
    expect(monthsLeft('2026-12-19', '2027-06-30')).toBe(7);
    expect(monthsLeft('2026-12-19', '2026-12-31')).toBe(1);
    expect(monthsLeft('2026-12-19', '2028-01-10')).toBe(14);
    expect(monthsLeft('2026-12-19', '2026-12-01')).toBe(0);
  });

  it('aporte mensal arredonda para cima, para não ficar faltando', () => {
    expect(monthlyNeeded(100000, 7)).toBe(14286);
    expect(14286 * 7).toBeGreaterThanOrEqual(100000);
    expect(monthlyNeeded(0, 5)).toBe(0);
    expect(monthlyNeeded(-5, 0)).toBe(0);
    expect(monthlyNeeded(5000, 0)).toBeNull();
  });
});
