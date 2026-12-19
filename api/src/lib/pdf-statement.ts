import { createHash } from 'node:crypto';
import { isValidDate } from './dates.js';
import { HttpError } from './http.js';
import { MAX_ENTRIES, parseAmountCents, type StatementEntry } from './statement.js';

/** O PDF viaja como texto: "pdf:base64,<dados>". O app converte o arquivo antes de enviar. */
export const PDF_PREFIX = 'pdf:base64,';
const MAX_PAGES = 60;
const MAX_PDF_BYTES = 1_500_000;

const bad = (code = 'invalid_statement') => new HttpError(400, code);

export const isPdfContent = (content: string) => content.startsWith(PDF_PREFIX);

const MONTHS: Record<string, string> = {
  jan: '01', fev: '02', mar: '03', abr: '04', mai: '05', jun: '06',
  jul: '07', ago: '08', set: '09', out: '10', nov: '11', dez: '12',
};

const AMOUNT = /[-+−]?\s*(?:R\$\s*)?[-+−]?\s*\d{1,3}(?:\.\d{3})*,\d{2}(?!\d)/g;
const OUT_WORDS = /\b(enviad|pagamento|pago|compra|d[eé]bito|saque|tarifa|boleto|transfer[eê]ncia enviada|pix enviado|fatura)/i;
const IN_WORDS = /\b(recebid|dep[oó]sito|cr[eé]dito|rendimento|estorno|reembolso|pix recebido|transfer[eê]ncia recebida)/i;

function lineDate(s: string): { date: string; rest: string } | null {
  let m = /^\s*(\d{2})[/-](\d{2})[/-](\d{4})\b\s*(.*)$/.exec(s);
  if (m) return ok(`${m[3]}-${m[2]}-${m[1]}`, m[4]);
  m = /^\s*(\d{4})-(\d{2})-(\d{2})\b\s*(.*)$/.exec(s);
  if (m) return ok(`${m[1]}-${m[2]}-${m[3]}`, m[4]);
  m = /^\s*(\d{1,2})\s+(?:de\s+)?([A-Za-zçÇ]{3})[A-Za-zçÇ]*\.?\s+(?:de\s+)?(\d{4})\b\s*(.*)$/.exec(s);
  const mm = m && MONTHS[m[2]!.toLowerCase()];
  if (m && mm) return ok(`${m[3]}-${mm}-${m[1]!.padStart(2, '0')}`, m[4]);
  return null;
}
function ok(date: string, rest = ''): { date: string; rest: string } | null {
  return isValidDate(date) ? { date, rest: rest ?? '' } : null;
}

export interface PdfLine {
  text: string;
  page: number;
  y: number;
}

const toCents = (raw: string): number | null => {
  const neg = /[-−]/.test(raw);
  const c = parseAmountCents(raw.replace(/[-+−R$\s]/g, ''));
  return c === null ? null : neg ? -c : c;
};
const labeled = (text: string, label: RegExp): number | null => {
  const m = new RegExp(`(?:${label.source}):?\\s*(?:R\\$\\s*)?([-−]?\\s*\\d{1,3}(?:\\.\\d{3})*,\\d{2})`, 'i').exec(text);
  return m ? toCents(m[1]!) : null;
};

/**
 * Lê as linhas de texto de um extrato em PDF. Aceita dois jeitos comuns:
 * uma data no começo de cada linha, ou um cabeçalho de dia ("19 DEZ 2026") seguido das linhas do dia.
 *
 * Sinal do valor, do mais ao menos confiável:
 *  1. coluna de saldo: se a linha traz valor e saldo, o saldo que subiu é entrada e o que desceu é saída
 *     (parte do "Saldo inicial" do cabeçalho, quando existe);
 *  2. sinal escrito no valor (-45,90 ou +45,90);
 *  3. palavras como "enviado" ou "recebido".
 * Sem nenhum dos três, recusa o arquivo: melhor falhar do que lançar um valor com o sinal errado.
 * Se o cabeçalho traz o total de entradas e saídas e a soma lida não bate, recusa também.
 */
export function parsePdfLines(input: (string | PdfLine)[]): StatementEntry[] {
  const lines: PdfLine[] = input.map((l, i) =>
    typeof l === 'string' ? { text: l, page: 0, y: -i } : l,
  );
  const clean = lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter((l) => l.text);
  const whole = clean.map((l) => l.text).join('\n');
  const startBalance = labeled(whole, /Saldo inicial/);
  const declaredIn = labeled(whole, /Entradas/);
  const declaredOut = labeled(whole, /Sa[ií]das/);

  type Row = { date: string; cents: number; id: string; own: string; page: number; y: number };
  const rows: Row[] = [];
  const orphans: PdfLine[] = [];
  let current: string | null = null;
  let prev: number | null = startBalance;
  let seenTable = false;

  for (const l of clean) {
    const text = l.text;
    if (/^data\b.*\bvalor\b/i.test(text)) {
      seenTable = true;
      continue;
    }
    if (/^\d+\s*\/\s*\d+$/.test(text)) continue; // "1/16"
    if (/^(total|saldo|resumo|per[ií]odo|entradas|sa[ií]das)/i.test(text)) continue;
    const found = lineDate(text);
    const body = found ? found.rest : text;
    if (found) current = found.date;
    const amounts = [...body.matchAll(AMOUNT)];
    if (!current || amounts.length === 0) {
      if (seenTable && !found && amounts.length === 0) orphans.push(l);
      continue;
    }
    const first = amounts[0]!;
    const token = first[0].replace('−', '-');
    const value = toCents(token);
    if (value === null || value === 0) continue;
    const magnitude = Math.abs(value);
    const balance = amounts.length > 1 ? toCents(amounts[1]![0]) : null;

    let cents: number | null = null;
    if (balance !== null && prev !== null) {
      if (balance - prev === magnitude) cents = magnitude;
      else if (balance - prev === -magnitude) cents = -magnitude;
    }
    if (cents === null) {
      if (token.includes('-')) cents = -magnitude;
      else if (token.startsWith('+')) cents = magnitude;
      else if (OUT_WORDS.test(body) && !IN_WORDS.test(body)) cents = -magnitude;
      else if (IN_WORDS.test(body) && !OUT_WORDS.test(body)) cents = magnitude;
      else throw bad('pdf_ambiguous');
    }
    if (balance !== null) prev = balance;

    const withoutAmounts = body.replace(AMOUNT, ' ');
    const idm = /\b(\d{8,})\b/.exec(withoutAmounts);
    const own = withoutAmounts.replace(idm?.[1] ?? '\u0000', ' ').replace(/\s+/g, ' ').trim();
    rows.push({ date: current, cents, id: idm?.[1] ?? '', own, page: l.page, y: l.y });
  }
  if (rows.length === 0) throw bad();
  if (rows.length > MAX_ENTRIES) throw bad('statement_too_large');

  // Descrição que quebra em várias linhas: cada linha solta vai para a linha de valor mais próxima da página.
  const parts = new Map<Row, { y: number; text: string }[]>(rows.map((r) => [r, [{ y: r.y, text: r.own }]]));
  for (const o of orphans) {
    let best: Row | undefined;
    for (const r of rows) {
      if (r.page !== o.page) continue;
      if (!best || Math.abs(r.y - o.y) < Math.abs(best.y - o.y)) best = r;
    }
    if (best && Math.abs(best.y - o.y) <= 40) parts.get(best)!.push({ y: o.y, text: o.text });
  }

  const sumIn = rows.filter((r) => r.cents > 0).reduce((a, r) => a + r.cents, 0);
  const sumOut = rows.filter((r) => r.cents < 0).reduce((a, r) => a + r.cents, 0);
  if ((declaredIn !== null && declaredIn !== sumIn) || (declaredOut !== null && declaredOut !== sumOut)) {
    throw bad('pdf_totals_mismatch');
  }

  const idCount = new Map<string, number>();
  for (const r of rows) if (r.id) idCount.set(r.id, (idCount.get(r.id) ?? 0) + 1);
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const memo = (parts.get(r) ?? [])
      .sort((a, b) => b.y - a.y)
      .map((p) => p.text)
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    const key = `${r.id}|${r.date}|${r.cents}|${r.id ? '' : memo}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    let fitid: string;
    if (r.id) fitid = (idCount.get(r.id) ?? 0) > 1 ? `${r.id}:${r.date}:${r.cents}:${n}` : r.id;
    else fitid = `p-${createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 32)}`;
    return { fitid: fitid.slice(0, 100), date: r.date, amountCents: r.cents, memo };
  });
}

/** Extrai o texto do PDF, agrupando os pedaços de texto por linha (mesma altura na página). */
export async function pdfToLines(content: string): Promise<PdfLine[]> {
  const data = Buffer.from(content.slice(PDF_PREFIX.length), 'base64');
  if (data.length === 0 || data.length > MAX_PDF_BYTES || data.subarray(0, 5).toString('latin1') !== '%PDF-') throw bad();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const lines: PdfLine[] = [];
  let task: { promise: Promise<any>; destroy: () => Promise<void> } | undefined;
  try {
    task = pdfjs.getDocument({ data: new Uint8Array(data), useSystemFonts: false, verbosity: 0 });
    const doc = await task.promise;
    if (doc.numPages > MAX_PAGES) throw bad('statement_too_large');
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      const rows: { y: number; x: number; s: string }[] = [];
      for (const it of tc.items) {
        if (!('str' in it) || !it.str.trim()) continue;
        rows.push({ y: it.transform[5] as number, x: it.transform[4] as number, s: it.str });
      }
      rows.sort((a, b) => b.y - a.y || a.x - b.x);
      let cur: typeof rows = [];
      const flush = () => {
        if (cur.length) lines.push({ text: cur.sort((a, b) => a.x - b.x).map((r) => r.s).join(' '), page: p, y: cur[0]!.y });
        cur = [];
      };
      for (const r of rows) {
        if (cur.length && Math.abs(cur[0]!.y - r.y) > 2.5) flush();
        cur.push(r);
      }
      flush();
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw bad();
  } finally {
    await task?.destroy().catch(() => undefined);
  }
  return lines;
}

/** Nome do titular: a linha que vem logo depois de "EXTRATO DE CONTA", se parecer um nome. */
export function pdfHolder(lines: PdfLine[]): string | null {
  const texts = lines.map((l) => l.text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const i = texts.findIndex((t) => /^extrato de conta/i.test(t));
  const next = i >= 0 ? texts[i + 1] : undefined;
  return next && !/\d/.test(next) && next.split(' ').length >= 2 && next.length <= 80 ? next : null;
}

/**
 * Saldo da conta no fim do extrato: o "Saldo final" do cabeçalho, quando existe; senão o saldo da
 * linha mais recente (extratos que trazem uma coluna "Saldo" em cada linha).
 */
export function pdfEndBalance(lines: PdfLine[]): { cents: number; on: string | null } | null {
  const texts = lines.map((l) => l.text.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const labeledCents = labeled(texts.join('\n'), /Saldo final|Saldo em conta|Saldo atual/);
  if (labeledCents !== null) return { cents: labeledCents, on: null };

  const rows: { on: string; cents: number; idx: number }[] = [];
  texts.forEach((t, idx) => {
    const d = /^(\d{2})[-/](\d{2})[-/](\d{4})\b/.exec(t);
    if (!d) return;
    const money = [...t.matchAll(/R?\$?\s?[-−]?\s?\d{1,3}(?:\.\d{3})*,\d{2}/g)].map((m) => m[0]);
    if (money.length < 2) return;
    const cents = toCents(money[money.length - 1]!);
    if (cents !== null) rows.push({ on: `${d[3]}-${d[2]}-${d[1]}`, cents, idx });
  });
  if (rows.length === 0) return null;
  const newestFirst = rows[0]!.on >= rows[rows.length - 1]!.on;
  const best = rows.reduce((a, b) => (b.on > a.on || (b.on === a.on && (newestFirst ? b.idx < a.idx : b.idx > a.idx)) ? b : a));
  return { cents: best.cents, on: best.on };
}

export async function parsePdfStatement(
  content: string,
): Promise<{ entries: StatementEntry[]; holder: string | null; balance: { cents: number; on: string | null } | null }> {
  const lines = await pdfToLines(content);
  return { entries: parsePdfLines(lines), holder: pdfHolder(lines), balance: pdfEndBalance(lines) };
}
