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

/**
 * Lê as linhas de texto de um extrato em PDF. Aceita dois jeitos comuns:
 * uma data no começo de cada linha, ou um cabeçalho de dia ("19 DEZ 2026") seguido das linhas do dia.
 * Quando a linha tem dois valores (valor e saldo), vale o primeiro. Sem sinal e sem palavra que
 * indique entrada ou saída, recusa o arquivo: melhor falhar do que lançar um valor com o sinal errado.
 */
export function parsePdfLines(lines: string[]): StatementEntry[] {
  const raw: { date: string; amountCents: number; memo: string; id: string }[] = [];
  let current: string | null = null;
  for (const text of lines.map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)) {
    if (/^(total|saldo|resumo|per[ií]odo)/i.test(text)) continue;
    const found = lineDate(text);
    const body = found ? found.rest : text;
    if (found) current = found.date;
    const amounts = [...body.matchAll(AMOUNT)];
    if (!current || amounts.length === 0) continue;
    const first = amounts[0]!;
    const token = first[0].replace('−', '-');
    let cents = parseAmountCents(token.replace(/[-+R$\s]/g, ''));
    if (cents === null) continue;
    const memoText = body.replace(AMOUNT, ' ').trim();
    const signed = token.includes('-');
    const plus = /^\+/.test(token);
    if (signed) cents = -cents;
    else if (!plus) {
      if (OUT_WORDS.test(body) && !IN_WORDS.test(body)) cents = -cents;
      else if (!(IN_WORDS.test(body) && !OUT_WORDS.test(body))) throw bad('pdf_ambiguous');
    }
    const idm = /\b(\d{8,})\b/.exec(memoText);
    raw.push({
      date: current,
      amountCents: cents,
      id: idm?.[1] ?? '',
      memo: memoText.replace(idm?.[1] ?? '\u0000', '').replace(/\s+/g, ' ').trim().slice(0, 200),
    });
  }
  if (raw.length === 0) throw bad();
  if (raw.length > MAX_ENTRIES) throw bad('statement_too_large');
  const seen = new Map<string, number>();
  return raw.map((r) => {
    const key = `${r.id}|${r.date}|${r.amountCents}|${r.id ? '' : r.memo}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    const fitid = `p-${createHash('sha256').update(`${key}|${n}`).digest('hex').slice(0, 32)}`;
    return { fitid, date: r.date, amountCents: r.amountCents, memo: r.memo };
  });
}

/** Extrai o texto do PDF, agrupando os pedaços de texto por linha (mesma altura na página). */
export async function pdfToLines(content: string): Promise<string[]> {
  const data = Buffer.from(content.slice(PDF_PREFIX.length), 'base64');
  if (data.length === 0 || data.length > MAX_PDF_BYTES || data.subarray(0, 5).toString('latin1') !== '%PDF-') throw bad();
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const lines: string[] = [];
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
        if (cur.length) lines.push(cur.sort((a, b) => a.x - b.x).map((r) => r.s).join(' '));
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

export async function parsePdfStatement(content: string): Promise<StatementEntry[]> {
  return parsePdfLines(await pdfToLines(content));
}
