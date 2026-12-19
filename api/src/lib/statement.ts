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

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
  const sep = firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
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
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(s);
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  const date = br ? `${br[3]}-${br[2]}-${br[1]}` : iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : '';
  return isValidDate(date) ? date : null;
}

function parseCsv(text: string): StatementEntry[] {
  const rows = parseCsvRows(text);
  const header = (rows[0] ?? []).map(norm);
  const col = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const iDate = col('data', 'date');
  const iAmount = col('valor', 'amount');
  const iId = col('identificador', 'id');
  const iMemo = col('descricao', 'description', 'titulo', 'title');
  if (iDate < 0 || iAmount < 0) throw bad();

  const seen = new Map<string, number>();
  const entries: StatementEntry[] = [];
  for (const row of rows.slice(1)) {
    const date = csvDate(row[iDate] ?? '');
    const amountCents = parseAmountCents(row[iAmount] ?? '');
    if (!date || amountCents === null) throw bad();
    const memo = clean(iMemo >= 0 ? (row[iMemo] ?? '') : '');
    let fitid = iId >= 0 ? (row[iId] ?? '').trim() : '';
    if (!fitid) {
      // Sem identificador, o hash do conteúdo mantém a reimportação idempotente; a ordem separa linhas idênticas.
      const key = `${date}|${amountCents}|${memo}`;
      const n = (seen.get(key) ?? 0) + 1;
      seen.set(key, n);
      fitid = `h-${createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 32)}`;
    }
    if (fitid.length > 100) throw bad();
    entries.push({ fitid, date, amountCents, memo });
  }
  return entries;
}

// ------------------------------------------------------------------ entrada

/** Lê OFX ou CSV (detecta pelo conteúdo). Descarta valor zero e repetições do mesmo identificador. */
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
