import { describe, expect, it } from 'vitest';
import { parseMoney, parseNotes } from '../src/lib/notes.js';

const T = '2026-12-19';
const p = (s: string) => parseNotes(s, T);

describe('parseMoney', () => {
  it('entende formatos brasileiros', () => {
    expect(parseMoney('1.234,56')).toBe(123456);
    expect(parseMoney('R$ 89,9')).toBe(8990);
    expect(parseMoney('150')).toBe(15000);
    expect(parseMoney('12.50')).toBe(1250);
    expect(parseMoney('0')).toBeNull();
  });
});

describe('parseNotes', () => {
  it('lê data, descrição e valor, e usa hoje se não houver data', () => {
    const { rows } = p('05/12 aluguel 1.200,00\nMercado 89,90');
    expect(rows).toEqual([
      { line: 1, date: '2026-12-05', kind: 'expense', cents: 120000, description: 'aluguel' },
      { line: 2, date: '2026-12-19', kind: 'expense', cents: 8990, description: 'Mercado' },
    ]);
  });

  it('seções definem entrada e saída; sinais e palavras mandam mais que a seção', () => {
    const { rows } = p('Entradas\nAna 150 pix\nSaídas\nLuz 98,50\n+ 20 troco\nRecebi 300 da Bia\n-15 estacionamento');
    expect(rows.map((r) => [r.description, r.kind, r.cents])).toEqual([
      ['Ana pix', 'income', 15000],
      ['Luz', 'expense', 9850],
      ['troco', 'income', 2000],
      ['Recebi da Bia', 'income', 30000],
      ['estacionamento', 'expense', 1500],
    ]);
  });

  it('título de mês vale para as linhas seguintes (dia 1 ou "dia N")', () => {
    const { rows, ignored } = p('Novembro 2026\nInternet 120\ndia 10 farmácia 45,30\nDezembro\n20/11 conta velha 10\numa observação qualquer');
    expect(rows.map((r) => [r.date, r.description, r.cents])).toEqual([
      ['2026-11-01', 'Internet', 12000],
      ['2026-11-10', 'farmácia', 4530],
      ['2026-11-20', 'conta velha', 1000],
    ]);
    expect(ignored).toEqual([{ line: 6, text: 'uma observação qualquer' }]);
  });

  it('marcadores de lista e R$ no meio da frase', () => {
    const { rows } = p('• Padaria R$ 12,50\n[x] Uber 22,00\n✅ 30/12/2026 presente 100');
    expect(rows.map((r) => [r.date, r.description, r.cents])).toEqual([
      ['2026-12-19', 'Padaria', 1250],
      ['2026-12-19', 'Uber', 2200],
      ['2026-12-30', 'presente', 10000],
    ]);
  });

  it('data impossível não vira data, e texto sem valor é ignorado', () => {
    const { rows, ignored } = p('31/02 teste 10\nsó texto');
    expect(rows[0]!.date).toBe('2026-12-19');
    expect(ignored).toHaveLength(1);
  });
});
