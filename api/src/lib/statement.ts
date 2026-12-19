import { createHash } from 'node:crypto';
import { isValidDate } from './dates.js';
import { HttpError, MAX_CENTS } from './http.js';

/** Uma linha do extrato. `amountCents` tem sinal: negativo = saída. */
export interface StatementEntry {
  fitid: string;
  date: string;
  amountCents: number;
  memo: string;
}

export const MAX_ENTRIES = 2000;
export const MAX_STATEMENT_CHARS = 2_000_000;

const bad = (code = 'invalid_statement') => new HttpError(400, code);

/** "-1234.56", "1.234,56" ou "12" para centavos, sem passar por ponto flutuante. `null` se inválido. */
export function parseAmountCents(raw: string): number | null {
  let s = raw.trim().replace(/\s/g, '').replace(/^R\$/i, '');
  const negative = s.startsWith('-') || (s.startsWith('(') && s.endsWith(')'));
  s = s.replace(/^[-+(]/, '').replace(/\)$/, '');
  if (s.includes(',') && s.includes('.')) {
    // o último separador é o decimal
    s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  } else if (s.includes(',')) {
    s = s.replace(',', '.');
  }
  const m = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(s);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(cents) || cents > MAX_CENTS) return null;
  return negative ? -cents : cents;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&');
}

const clean = (s: string) => decodeEntities(s).replace(/\s+/g, ' ').trim().slice(0, 200);

// ------------------------------------------------------------------ OFX

function tag(block: string, name: string): string | undefined {
  const m = new RegExp(`<${name}>\\s*([^<\\r\\n]*)`, 'i').exec(block);
  return m?.[1]?.trim();
}

function parseOfx(text: string): StatementEntry[] {
  const blocks = [
    ...text.matchAll(
      /<STMTTRN>([\s\S]*?)(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTTRNRS>|<\/STMTRS>|<\/CCSTMTRS>|$)/gi,
    ),
  ];
  const entries: StatementEntry[] = [];
  for (const [, block = ''] of blocks) {
    const fitid = tag(block, 'FITID');
    const posted = tag(block, 'DTPOSTED');
    const amount = tag(block, 'TRNAMT');
    if (!fitid || !posted || amount === undefined) throw bad();
    const d = /^(\d{4})(\d{2})(\d{2})/.exec(posted);
    const date = d ? `${d[1]}-${d[2]}-${d[3]}` : '';
    const amountCents = parseAmountCents(amount);
    if (!isValidDate(date) || amountCents === null || fitid.length > 100) throw bad();
    entries.push({ fitid, date, amountCents, memo: clean(tag(block, 'MEMO') ?? tag(block, 'NAME') ?? '') });
  }
  return entries;
}

// ------------------------------------------------------------------ CSV

function parseCsvRows(text: string, sep: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase();

function csvDate(raw: string): string | null {
  const s = raw.trim();
  const br = /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const date = br ? `${br[3]}-${br[2]}-${br[1]}` : iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
  return isValidDate(date) ? date : null;
}

// Nomes de coluna aceitos (já sem acento e em minúsculas). Cobre o CSV da conta do Nubank e os
// layouts de extrato do Mercado Pago; o cabeçalho pode vir depois de linhas de resumo.
const DATE_COLS = ['data', 'date', 'release_date', 'data da liberacao', 'data da operacao', 'data do lancamento'];
const AMOUNT_COLS = ['valor', 'amount', 'transaction_net_amount', 'valor liquido', 'net_amount'];
const CREDIT_COLS = ['net_credit_amount', 'credito', 'creditos', 'entrada', 'entradas'];
const DEBIT_COLS = ['net_debit_amount', 'debito', 'debitos', 'saida', 'saidas'];
const ID_COLS = ['identificador', 'id', 'reference_id', 'source_id', 'id da operacao', 'id da transacao', 'numero da operacao'];
const MEMO_COLS = ['descricao', 'description', 'titulo', 'title', 'transaction_type', 'tipo de transacao', 'tipo de operacao', 'detalhe'];

interface Layout {
  header: number;
  date: number;
  amount: number;
  credit: number;
  debit: number;
  id: number;
  memo: number;
}

function findLayout(rows: string[][]): Layout | null {
  for (let i = 0; i < Math.min(rows.length, 40); i++) {
    const names = rows[i]!.map(norm);
    const col = (list: string[]) => names.findIndex((n) => list.includes(n));
    const date = col(DATE_COLS);
    const amount = col(AMOUNT_COLS);
    const credit = col(CREDIT_COLS);
    const debit = col(DEBIT_COLS);
    if (date >= 0 && (amount >= 0 || (credit >= 0 && debit >= 0))) {
      return { header: i, date, amount, credit, debit, id: col(ID_COLS), memo: col(MEMO_COLS) };
    }
  }
  return null;
}

function parseCsv(text: string): StatementEntry[] {
  let layout: Layout | null = null;
  let rows: string[][] = [];
  for (const sep of [';', ',', '\t']) {
    rows = parseCsvRows(text, sep);
    layout = findLayout(rows);
    if (layout) break;
  }
  if (!layout) throw bad();

  const raw: { id: string; date: string; amountCents: number; memo: string }[] = [];
  for (const row of rows.slice(layout.header + 1)) {
    const dateCell = (row[layout.date] ?? '').trim();
    if (!dateCell) continue; // linhas de resumo ou rodapé
    const date = csvDate(dateCell);
    if (!date) {
      // Rodapé tipo "Total;;" (sem valor) é ignorado; data inválida numa linha com valor é erro.
      const hasValue =
        layout.amount >= 0
          ? (row[layout.amount] ?? '').trim() !== ''
          : (row[layout.credit] ?? '').trim() !== '' || (row[layout.debit] ?? '').trim() !== '';
      if (!hasValue) continue;
      throw bad();
    }
    let amountCents: number | null;
    if (layout.amount >= 0) {
      amountCents = parseAmountCents(row[layout.amount] ?? '');
    } else {
      const credit = (row[layout.credit] ?? '').trim();
      const debit = (row[layout.debit] ?? '').trim();
      const c = credit ? parseAmountCents(credit) : 0;
      const d = debit ? parseAmountCents(debit) : 0;
      amountCents = c === null || d === null ? null : Math.abs(c) - Math.abs(d);
    }
    if (amountCents === null) throw bad();
    raw.push({
      id: layout.id >= 0 ? (row[layout.id] ?? '').trim() : '',
      date,
      amountCents,
      memo: clean(layout.memo >= 0 ? (row[layout.memo] ?? '') : ''),
    });
  }

  // Identificador repetido (ex.: venda e tarifa com a mesma referência) não pode apagar linhas:
  // quando se repete, entra data, valor e ordem. Reimportar o mesmo arquivo gera os mesmos ids.
  const idCount = new Map<string, number>();
  for (const r of raw) if (r.id) idCount.set(r.id, (idCount.get(r.id) ?? 0) + 1);
  const seen = new Map<string, number>();
  return raw.map((r) => {
    let fitid = r.id;
    const key = fitid ? `${fitid}|${r.date}|${r.amountCents}` : `${r.date}|${r.amountCents}|${r.memo}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    if (!fitid) fitid = `h-${createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 32)}`;
    else if ((idCount.get(fitid) ?? 0) > 1) fitid = `${fitid}:${r.date}:${r.amountCents}:${n}`;
    if (fitid.length > 100) throw bad();
    return { fitid, date: r.date, amountCents: r.amountCents, memo: r.memo };
  });
}

// ------------------------------------------------------------------ entrada

/** Lê OFX ou CSV (detecta pelo conteúdo). Descarta valor zero e repetições do mesmo identificador. */
/** Saldo final que o próprio OFX informa (LEDGERBAL), se vier. */
export function ofxBalance(text: string): { cents: number; on: string | null } | null {
  const block = /<LEDGERBAL>([\s\S]*?)(?=<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>|$)/i.exec(text)?.[1];
  if (!block) return null;
  const amount = tag(block, 'BALAMT');
  const cents = amount === undefined ? null : parseAmountCents(amount);
  if (cents === null) return null;
  const d = /^(\d{4})(\d{2})(\d{2})/.exec(tag(block, 'DTASOF') ?? '');
  const on = d ? `${d[1]}-${d[2]}-${d[3]}` : null;
  return { cents, on: on && isValidDate(on) ? on : null };
}

export function parseStatement(content: string): { format: 'ofx' | 'csv'; entries: StatementEntry[] } {
  if (content.length > MAX_STATEMENT_CHARS) throw bad('statement_too_large');
  const format = /<OFX|<STMTTRN/i.test(content) ? 'ofx' : 'csv';
  const parsed = format === 'ofx' ? parseOfx(content) : parseCsv(content);
  const ids = new Set<string>();
  const entries = parsed.filter((e) => {
    if (e.amountCents === 0 || ids.has(e.fitid)) return false;
    ids.add(e.fitid);
    return true;
  });
  if (entries.length === 0) throw bad('empty_statement');
  if (entries.length > MAX_ENTRIES) throw bad('statement_too_large');
  return { format, entries };
}

/** Igual a `parseStatement`, mas também aceita PDF (enviado como "pdf:base64,..."). */
export async function parseStatementAny(
  content: string,
): Promise<{ format: 'ofx' | 'csv' | 'pdf'; entries: StatementEntry[]; holder: string | null; balance: { cents: number; on: string | null } | null }> {
  const { isPdfContent, parsePdfStatement } = await import('./pdf-statement.js');
  if (!isPdfContent(content)) {
    const parsed = parseStatement(content);
    return { ...parsed, holder: null, balance: parsed.format === 'ofx' ? ofxBalance(content) : null };
  }
  if (content.length > MAX_STATEMENT_CHARS) throw bad('statement_too_large');
  const ids = new Set<string>();
  const pdf = await parsePdfStatement(content);
  const entries = pdf.entries.filter((e) => {
    if (e.amountCents === 0 || ids.has(e.fitid)) return false;
    ids.add(e.fitid);
    return true;
  });
  if (entries.length === 0) throw bad('empty_statement');
  return { format: 'pdf', entries, holder: pdf.holder, balance: pdf.balance };
}
