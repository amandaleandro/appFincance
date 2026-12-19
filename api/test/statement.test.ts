import { describe, expect, it } from 'vitest';
import { parseAmountCents, parseStatement } from '../src/lib/statement.js';

const OFX = `OFXHEADER:100
DATA:OFXSGML
VERSION:102
CHARSET:1252

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261215120000[-3:BRT]
<TRNAMT>-45.90
<FITID>aaaaaaaa-0001
<MEMO>Compra &amp; Cia
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261216
<TRNAMT>1500.00
<FITID>aaaaaaaa-0002
<MEMO>Transferência recebida - Atlética
</STMTTRN>
<STMTTRN>
<TRNTYPE>OTHER
<DTPOSTED>20261217
<TRNAMT>0.00
<FITID>aaaaaaaa-0003
<MEMO>Zero
</STMTTRN>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261215
<TRNAMT>-45.90
<FITID>aaaaaaaa-0001
<MEMO>repetida
</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

describe('valores', () => {
  it('converte para centavos sem ponto flutuante', () => {
    expect(parseAmountCents('-45.90')).toBe(-4590);
    expect(parseAmountCents('1500')).toBe(150000);
    expect(parseAmountCents('1.234,56')).toBe(123456);
    expect(parseAmountCents('1,234.56')).toBe(123456);
    expect(parseAmountCents('0,5')).toBe(50);
    expect(parseAmountCents('0.29')).toBe(29); // 0.29*100 em float dá 28.999...
    expect(parseAmountCents('R$ 10,00')).toBe(1000);
    expect(parseAmountCents('(10.00)')).toBe(-1000);
  });
  it('recusa lixo e valores absurdos', () => {
    for (const bad of ['', 'abc', '1.2.3', '12.345', '1e5', '99999999999999.00', '--5']) {
      expect(parseAmountCents(bad), bad).toBeNull();
    }
  });
});

describe('OFX', () => {
  it('lê entradas, ignora valor zero e repetição, decodifica entidades', () => {
    const { format, entries } = parseStatement(OFX);
    expect(format).toBe('ofx');
    expect(entries).toEqual([
      { fitid: 'aaaaaaaa-0001', date: '2026-12-15', amountCents: -4590, memo: 'Compra & Cia' },
      { fitid: 'aaaaaaaa-0002', date: '2026-12-16', amountCents: 150000, memo: 'Transferência recebida - Atlética' },
    ]);
  });
  it('lê OFX em XML com tags fechadas', () => {
    const xml = `<OFX><STMTTRN><DTPOSTED>20261201</DTPOSTED><TRNAMT>-10.00</TRNAMT><FITID>x1</FITID><MEMO>Café</MEMO></STMTTRN></OFX>`;
    expect(parseStatement(xml).entries[0]).toMatchObject({ fitid: 'x1', amountCents: -1000, memo: 'Café' });
  });
  it('recusa transação sem FITID, data ou valor inválidos', () => {
    const wrap = (inner: string) => `<OFX><STMTTRN>${inner}</STMTTRN></OFX>`;
    expect(() => parseStatement(wrap('<DTPOSTED>20261201<TRNAMT>-1.00'))).toThrow();
    expect(() => parseStatement(wrap('<DTPOSTED>20261301<TRNAMT>-1.00<FITID>a'))).toThrow();
    expect(() => parseStatement(wrap('<DTPOSTED>20261201<TRNAMT>x<FITID>a'))).toThrow();
  });
});

describe('CSV', () => {
  it('lê o CSV da conta com identificador', () => {
    const csv = `Data,Valor,Identificador,Descrição
15/12/2026,-45.90,id-1,"Compra, mercado"
16/12/2026,1500.00,id-2,Pix recebido`;
    const { format, entries } = parseStatement(csv);
    expect(format).toBe('csv');
    expect(entries).toEqual([
      { fitid: 'id-1', date: '2026-12-15', amountCents: -4590, memo: 'Compra, mercado' },
      { fitid: 'id-2', date: '2026-12-16', amountCents: 150000, memo: 'Pix recebido' },
    ]);
  });
  it('sem identificador gera ids estáveis, e linhas idênticas continuam distintas', () => {
    const csv = `Data;Valor;Descricao\n01/12/2026;-5,00;Café\n01/12/2026;-5,00;Café`;
    const a = parseStatement(csv).entries;
    const b = parseStatement(csv).entries;
    expect(a).toHaveLength(2);
    expect(a[0]!.fitid).not.toBe(a[1]!.fitid);
    expect(a.map((e) => e.fitid)).toEqual(b.map((e) => e.fitid));
  });
  it('recusa arquivo sem as colunas esperadas ou vazio', () => {
    expect(() => parseStatement('foo,bar\n1,2')).toThrow();
    expect(() => parseStatement('Data,Valor\n')).toThrow();
  });
});

describe('CSV estilo Mercado Pago (layouts prováveis)', () => {
  it('cabeçalho depois do resumo, ponto e vírgula, data dd-mm-aaaa e valores 1.234,56', () => {
    const csv = [
      'INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
      '100,00;1.500,00;-45,90;1.554,10',
      '',
      'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
      '15-12-2026;Pix recebido Atlética;123456789;1.500,00;1.600,00',
      '16-12-2026;Compra Mercado Livre;987654321;-45,90;1.554,10',
    ].join('\n');
    const { format, entries } = parseStatement(csv);
    expect(format).toBe('csv');
    expect(entries).toEqual([
      { fitid: '123456789', date: '2026-12-15', amountCents: 150000, memo: 'Pix recebido Atlética' },
      { fitid: '987654321', date: '2026-12-16', amountCents: -4590, memo: 'Compra Mercado Livre' },
    ]);
  });

  it('colunas separadas de crédito e débito', () => {
    const csv = 'Data;Descrição;ID da operação;Crédito;Débito\n01/12/2026;Venda;111;250,00;\n02/12/2026;Tarifa;222;;12,50\n03/12/2026;Saque;333;;-40,00';
    expect(parseStatement(csv).entries.map((e) => [e.date, e.amountCents, e.fitid])).toEqual([
      ['2026-12-01', 25000, '111'],
      ['2026-12-02', -1250, '222'],
      ['2026-12-03', -4000, '333'],
    ]);
  });

  it('identificador repetido não apaga linhas e continua estável ao reimportar', () => {
    const csv = 'Data;Valor;ID;Descrição\n01/12/2026;100,00;777;Venda\n01/12/2026;-5,00;777;Tarifa\n01/12/2026;-5,00;777;Tarifa';
    const a = parseStatement(csv).entries;
    const b = parseStatement(csv).entries;
    expect(a).toHaveLength(3);
    expect(new Set(a.map((e) => e.fitid)).size).toBe(3);
    expect(a.map((e) => e.fitid)).toEqual(b.map((e) => e.fitid));
  });

  it('ignora linhas sem data (rodapé) e recusa data inválida', () => {
    expect(parseStatement('Data;Valor\n01/12/2026;10,00\n;\nTotal;;').entries).toHaveLength(1);
    expect(() => parseStatement('Data;Valor\n32/12/2026;10,00')).toThrow();
  });

  it('o CSV do Nubank com vírgula continua funcionando', () => {
    expect(parseStatement('Data,Valor,Identificador,Descrição\n15/12/2026,-45.90,id-1,Mercado').entries[0]).toMatchObject({
      fitid: 'id-1',
      amountCents: -4590,
    });
  });
});
