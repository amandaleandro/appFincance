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
    expect(e[0]!.fitid).toBe('1234567890');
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

  it('formato do Mercado Pago: entrada vem sem sinal, o saldo decide; confere com o cabeçalho', () => {
    const e = parsePdfLines([
      'EXTRATO DE CONTA',
      'Entradas: R$ 77,83 Saldo inicial: R$ 1.000,00',
      'Saídas: R$ -60,00 Saldo final: R$ 1.017,83',
      'Data Descrição ID da operação Valor Saldo',
      '01-11-2026 Pagamento com Pix MERCADO TESTE 186136994923 R$ -50,00 R$ 950,00',
      '02-11-2026 Rendimentos 1752542810967 R$ 2,84 R$ 952,84',
      '03-11-2026 Liberação de dinheiro Venda com Pix 187607182002 R$ 74,99 R$ 1.027,83',
      '03-11-2026 Pix enviado Fulano 187607182003 R$ -10,00 R$ 1.017,83',
    ]);
    expect(e.map((x) => x.amountCents)).toEqual([-5000, 284, 7499, -1000]);
    expect(e[0]!.fitid).toBe('186136994923');
  });

  it('descrição quebrada em várias linhas é juntada pela posição na página', () => {
    const L = (text: string, y: number) => ({ text, page: 1, y });
    const e = parsePdfLines([
      L('Data Descrição ID da operação Valor Saldo', 800),
      L('Pagamento com Pix', 760),
      L('01-11-2026 186136994923 R$ -112,57 R$ 887,43', 750),
      L('SUPERMERCADOS TESTE SA', 740),
      L('Pix enviado Maria', 700),
      L('02-11-2026 187196086800 R$ 5,00 R$ 892,43', 690),
    ]);
    expect(e[0]!.memo).toBe('Pagamento com Pix SUPERMERCADOS TESTE SA');
    expect(e[1]!.memo).toBe('Pix enviado Maria');
    expect(e[1]!.amountCents).toBe(500);
  });

  it('recusa quando a soma lida não bate com o total do cabeçalho (linha perdida)', () => {
    expect(() =>
      parsePdfLines([
        'Entradas: R$ 100,00 Saldo inicial: R$ 0,00',
        'Saídas: R$ -10,00',
        'Data Descrição ID da operação Valor Saldo',
        '01-11-2026 Pix enviado X 187607182003 R$ -10,00 R$ -10,00',
      ]),
    ).toThrow();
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

import { pdfEndBalance } from '../src/lib/pdf-statement.js';
describe('saldo final do PDF', () => {
  const L = (text: string) => ({ text, page: 1, y: 0 });
  it('usa o saldo da linha mais recente quando não há "Saldo final" (mais novo primeiro)', () => {
    const b = pdfEndBalance([
      L('Data Descricao ID da operacao Valor Saldo'),
      L('19-12-2026 Pagamento Mercado Livre 123 R$ -45,90 R$ 954,10'),
      L('18-12-2026 Pix recebido 124 R$ 150,00 R$ 1.000,00'),
      L('17-12-2026 Transferencia enviada 125 R$ -1.000,00 R$ 850,00'),
    ]);
    expect(b).toEqual({ cents: 95410, on: '2026-12-19' });
  });
  it('mais antigo primeiro também funciona, e o "Saldo final" do cabeçalho vence', () => {
    expect(pdfEndBalance([L('17/12/2026 a 1 R$ 10,00 R$ 100,00'), L('18/12/2026 b 2 R$ 5,00 R$ 105,00')])).toEqual({ cents: 10500, on: '2026-12-18' });
    expect(pdfEndBalance([L('Saldo final: R$ 77,00'), L('17/12/2026 a 1 R$ 10,00 R$ 100,00')])).toEqual({ cents: 7700, on: null });
  });
});
