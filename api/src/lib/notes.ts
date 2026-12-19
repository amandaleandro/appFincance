import { normalizeText } from './categorize.js';

export interface NoteRow {
  /** Número da linha no texto colado (começa em 1), para a pessoa se achar. */
  line: number;
  date: string;
  kind: 'income' | 'expense';
  cents: number;
  description: string;
}
export interface NoteParse {
  rows: NoteRow[];
  /** Linhas com texto mas sem valor que não eram título: ficam de fora. */
  ignored: { line: number; text: string }[];
}

const MONTHS: Record<string, number> = {
  janeiro: 1, jan: 1, fevereiro: 2, fev: 2, marco: 3, mar: 3, abril: 4, abr: 4, maio: 5, mai: 5, junho: 6, jun: 6,
  julho: 7, jul: 7, agosto: 8, ago: 8, setembro: 9, set: 9, outubro: 10, out: 10, novembro: 11, nov: 11, dezembro: 12, dez: 12,
};
const INCOME_SECTION = /^(entradas?|recebimentos?|receitas?|ganhos?|recebi|a receber)$/;
const EXPENSE_SECTION = /^(saidas?|gastos?|despesas?|contas|a pagar|pagamentos?|paguei)$/;
const INCOME_WORDS = /\b(recebi|recebido|recebimento|entrada|salario|ganhei|venda|vendi|pix recebido|deposito|reembolso)\b/;
const EXPENSE_WORDS = /\b(paguei|pago|gastei|compra|comprei|despesa|mensalidade|conta de)\b/;

const pad = (n: number) => String(n).padStart(2, '0');
const validDate = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const fullYear = (y: number) => (y < 100 ? 2000 + y : y);

/** "1.234,56", "89,9", "12.50", "150" para centavos. */
export function parseMoney(raw: string): number | null {
  let s = raw.replace(/[^\d.,]/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (s.includes('.')) {
    const decimals = s.length - s.lastIndexOf('.') - 1;
    if (decimals > 2 || s.split('.').length > 2) s = s.replace(/\./g, '');
  }
  const v = Number(s);
  if (!Number.isFinite(v) || v <= 0) return null;
  const cents = Math.round(v * 100);
  return cents <= 1_000_000_000 ? cents : null;
}

/** Lê um texto livre (como o das Notas) e devolve lançamentos prováveis. Nada é gravado aqui. */
export function parseNotes(text: string, today: string): NoteParse {
  const [ty, tm] = today.split('-').map(Number) as [number, number];
  let ctxYear = ty;
  let ctxMonth: number | null = null;
  let section: 'income' | 'expense' = 'expense';
  const rows: NoteRow[] = [];
  const ignored: NoteParse['ignored'] = [];

  text.split(/\r?\n/).forEach((original, idx) => {
    const line = idx + 1;
    let raw = original.replace(/[\u200b\ufeff]/g, '').trim();
    if (!raw) return;
    raw = raw.replace(/^(?:[-•*·▪️✅☑️✔️]+|\[[ xX]?\])\s+/u, '').trim(); // marcador de lista
    const norm = normalizeText(raw).replace(/[:.]+$/, '').trim();

    // títulos: seção (Entradas/Saídas) e mês (Dezembro, Dez/2026, 12/2026)
    if (INCOME_SECTION.test(norm)) return void (section = 'income');
    if (EXPENSE_SECTION.test(norm)) return void (section = 'expense');
    const mh = /^(?:mes de\s+)?([a-z]+)(?:\s*(?:de|\/|-)?\s*(\d{2,4}))?$/.exec(norm);
    if (mh && MONTHS[mh[1]!]) {
      ctxMonth = MONTHS[mh[1]!]!;
      if (mh[2]) ctxYear = fullYear(Number(mh[2]));
      return;
    }
    const nh = /^(\d{1,2})\/(\d{4})$/.exec(norm);
    if (nh && Number(nh[1]) >= 1 && Number(nh[1]) <= 12) {
      ctxMonth = Number(nh[1]);
      ctxYear = Number(nh[2]);
      return;
    }

    let rest = raw;
    // data explícita: 05/12, 05/12/26, 05/12/2026 ou "dia 5"
    let date: string | null = null;
    const dm = /(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?(?![\d/])/.exec(rest);
    if (dm) {
      const d = Number(dm[1]);
      const m = Number(dm[2]);
      const y = dm[3] ? fullYear(Number(dm[3])) : ctxYear;
      if (validDate(y, m, d)) {
        date = `${y}-${pad(m)}-${pad(d)}`;
        rest = rest.replace(dm[0], ' ');
      }
    } else {
      const dd = /\bdia\s+(\d{1,2})\b/i.exec(rest);
      if (dd) {
        const m = ctxMonth ?? tm;
        if (validDate(ctxYear, m, Number(dd[1]))) {
          date = `${ctxYear}-${pad(m)}-${pad(Number(dd[1]))}`;
          rest = rest.replace(dd[0], ' ');
        }
      }
    }

    // valor: prefere "R$ x" ou número com vírgula; senão o último número da linha
    const candidates = [...rest.matchAll(/(?:R\$\s*)?[+-]?\d[\d.]*(?:,\d{1,2})?/g)].filter((m) => parseMoney(m[0]) !== null);
    const pick =
      candidates.find((m) => /R\$/i.test(m[0])) ?? candidates.find((m) => m[0].includes(',')) ?? candidates[candidates.length - 1];
    if (!pick) return void ignored.push({ line, text: raw });
    const cents = parseMoney(pick[0])!;
    const signed = pick[0].replace(/R\$\s*/i, '').trim();
    const before = rest.slice(0, pick.index);
    const looseSign = /(?:^|\s)([+])\s*$/.exec(before) ? '+' : /(?:^|\s)[-–]\s*$/.test(before) ? '-' : '';
    rest = rest.replace(pick[0], ' ');
    if (looseSign) rest = rest.replace(/(?:^|\s)[+\-–]\s*(?=\s|$)/, ' ');

    const descNorm = normalizeText(rest);
    let kind: 'income' | 'expense' = section;
    if (signed.startsWith('+') || looseSign === '+') kind = 'income';
    else if (signed.startsWith('-') || looseSign === '-') kind = 'expense';
    else if (INCOME_WORDS.test(descNorm) && !EXPENSE_WORDS.test(descNorm)) kind = 'income';
    else if (EXPENSE_WORDS.test(descNorm) && !INCOME_WORDS.test(descNorm)) kind = 'expense';

    const description = rest.replace(/[|;]+/g, ' ').replace(/\s+[-–—:]\s+/g, ' ').replace(/^[\s\-–—:,.]+|[\s\-–—:,.]+$/g, '').replace(/\s+/g, ' ').slice(0, 200);
    if (!date) {
      const m = ctxMonth ?? tm;
      // com mês no título e sem dia, vale o dia 1; sem título, vale hoje
      date = ctxMonth === null ? today : `${ctxYear}-${pad(m)}-01`;
    }
    rows.push({ line, date, kind, cents, description: description || 'Anotação' });
  });

  return { rows, ignored };
}
