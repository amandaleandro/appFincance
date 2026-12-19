import { describe, expect, it } from 'vitest';
import { currentMonth, dayMonth, parseBRL, shiftMonth, whatsappLink } from './format';

describe('parseBRL', () => {
  it('entende formatos brasileiros e simples', () => {
    expect(parseBRL('1.234,56')).toBe(123_456);
    expect(parseBRL('R$ 12,5')).toBe(1_250);
    expect(parseBRL('150')).toBe(15_000);
    expect(parseBRL('12.50')).toBe(1_250);
    expect(parseBRL('1.234')).toBe(123_400);
    expect(parseBRL('0,99')).toBe(99);
  });
  it('rejeita vazio, zero e lixo', () => {
    expect(parseBRL('')).toBeNull();
    expect(parseBRL('0')).toBeNull();
    expect(parseBRL('abc')).toBeNull();
    expect(parseBRL('1,2,3')).toBeNull();
  });
  it('não perde centavo por ponto flutuante', () => {
    expect(parseBRL('0,29')).toBe(29);
    expect(parseBRL('1,15')).toBe(115);
  });
});

describe('meses', () => {
  it('avança e volta atravessando o ano', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(currentMonth(new Date(2026, 11, 19))).toBe('2026-12');
  });
  it('formata dia e mês', () => {
    expect(dayMonth('2026-12-05')).toBe('05/12');
  });
});

describe('whatsappLink', () => {
  it('acrescenta o 55 e codifica a mensagem', () => {
    expect(whatsappLink('(34) 99999-1234', 'Oi, tudo bem?')).toBe('https://wa.me/5534999991234?text=Oi%2C%20tudo%20bem%3F');
  });
  it('mantém o 55 quando já existe', () => {
    expect(whatsappLink('+55 34 99999-1234', 'x')).toContain('wa.me/5534999991234');
  });
  it('sem telefone válido, sem link', () => {
    expect(whatsappLink('', 'x')).toBeNull();
    expect(whatsappLink('1234', 'x')).toBeNull();
    expect(whatsappLink(null, 'x')).toBeNull();
  });
});
