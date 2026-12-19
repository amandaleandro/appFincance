import { describe, expect, it } from 'vitest';
import { parseStatementAny } from '../src/lib/statement.js';
import { PDF_PREFIX, parsePdfLines } from '../src/lib/pdf-statement.js';
import { makePdf } from './pdf-fixture.js';


describe('extrato em PDF', () => {
  it('linhas com data, valor com sinal e saldo ao lado: vale o primeiro valor', () => {
    const e = parsePdfLines([
      'Extrato Mercado Pago',
      'Data Descricao ID Valor Saldo',
      '19-12-2026 Pagamento Mercado 1234567890 R$ -45,90 R$ 954,10',
      '18-12-2026 Pix recebido Fulano 1234567891 R$ 150,00 R$ 1.000,00',
      'Total R$ 104,10',
    ]);
    expect(e).toHaveLength(2);
    expect(e[0]).toMatchObject({ date: '2026-12-19', amountCents: -4590 });
    expect(e[0]!.memo).toBe('Pagamento Mercado');
    expect(e[1]).toMatchObject({ date: '2026-12-18', amountCents: 15000 });
  });

  it('cabeçalho de dia seguido das linhas do dia', () => {
    const e = parsePdfLines([
      '19 DEZ 2026',
      'Transferência enviada pelo Pix Aluguel R$ 1.000,00',
      'Compra no débito Mercado R$ 45,90',
      '18 DEZ 2026',
      'Transferência recebida Maria + R$ 150,00',
    ]);
    expect(e.map((x) => [x.date, x.amountCents])).toEqual([
      ['2026-12-19', -100000],
      ['2026-12-19', -4590],
      ['2026-12-18', 15000],
    ]);
  });

  it('sem sinal e sem palavra que diga entrada ou saída: recusa, em vez de chutar o sinal', () => {
    expect(() => parsePdfLines(['19/12/2026 Movimentação 1234567890 R$ 45,90'])).toThrow();
  });

  it('ids são estáveis: ler o mesmo arquivo duas vezes dá os mesmos identificadores', () => {
    const lines = ['19/12/2026 Compra no débito X R$ -10,00', '19/12/2026 Compra no débito X R$ -10,00'];
    const a = parsePdfLines(lines);
    const b = parsePdfLines(lines);
    expect(a.map((x) => x.fitid)).toEqual(b.map((x) => x.fitid));
    expect(new Set(a.map((x) => x.fitid)).size).toBe(2);
  });

  it('lê um PDF de verdade (texto por posição na página)', async () => {
    const pdf = makePdf([
      'Extrato',
      '19/12/2026 Pagamento Mercado 1234567890 R$ -45,90 R$ 954,10',
      '18/12/2026 Pix recebido Fulano 1234567891 R$ 150,00 R$ 1.000,00',
    ]);
    const { format, entries } = await parseStatementAny(pdf);
    expect(format).toBe('pdf');
    expect(entries.map((x) => [x.date, x.amountCents])).toEqual([
      ['2026-12-19', -4590],
      ['2026-12-18', 15000],
    ]);
  });

  it('arquivo que não é PDF ou está corrompido dá erro de leitura, não 500', async () => {
    await expect(parseStatementAny(PDF_PREFIX + Buffer.from('nao sou pdf').toString('base64'))).rejects.toMatchObject({ status: 400 });
    await expect(parseStatementAny(PDF_PREFIX + Buffer.from('%PDF-1.4 quebrado').toString('base64'))).rejects.toMatchObject({ status: 400 });
    await expect(parseStatementAny(PDF_PREFIX)).rejects.toMatchObject({ status: 400 });
  });

  it('OFX e CSV continuam passando pelo mesmo caminho', async () => {
    const r = await parseStatementAny('Data;Valor;Identificador;Descrição\n19/12/2026;-45,90;x2;Mercado\n');
    expect(r.format).toBe('csv');
    expect(r.entries).toHaveLength(1);
  });
});
