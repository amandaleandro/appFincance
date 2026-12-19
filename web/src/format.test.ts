import { describe, expect, it } from 'vitest';
import { currentMonth, dayMonth, maskMoney, parseBRL, shiftMonth, whatsappLink } from './format';
import { phraseOfTheDay } from './motivation';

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

describe('máscara de valor', () => {
  it('monta o valor só com dígitos, até valores grandes', () => {
    expect(maskMoney('')).toBe('');
    expect(maskMoney('5')).toBe('0,05');
    expect(maskMoney('1000')).toBe('10,00');
    expect(maskMoney('1000000')).toBe('10.000,00');
    expect(maskMoney('10.000,00')).toBe('10.000,00');
    expect(maskMoney('000')).toBe('');
  });
  it('o que a máscara gera volta certo para centavos', () => {
    expect(parseBRL('10.000,00')).toBe(1_000_000);
    expect(parseBRL(maskMoney('123456789'))).toBe(123_456_789);
  });
});

describe('frase do dia', () => {
  it('é a mesma no dia todo e muda no dia seguinte', () => {
    const a = phraseOfTheDay(new Date(2026, 11, 19, 8));
    expect(phraseOfTheDay(new Date(2026, 11, 19, 22))).toBe(a);
    expect(phraseOfTheDay(new Date(2026, 11, 20, 8))).not.toBe(a);
  });
});
