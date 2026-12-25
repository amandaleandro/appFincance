import { normalizeText } from './categorize.js';
import { addDays } from './dates.js';

export type Command =
  | { type: 'help' }
  | { type: 'balance' }
  | { type: 'summary' }
  | { type: 'undo' }
  | { type: 'link'; code: string; bare?: boolean }
  | { type: 'entry'; sign: 1 | -1; cents: number; description: string; occurredOn: string }
  | { type: 'unknown' };

const EXPENSE_WORDS = ['gastei', 'gasto', 'paguei', 'pago', 'comprei', 'saiu', 'gastou', 'pagou'];
const INCOME_WORDS = ['recebi', 'ganhei', 'entrou', 'recebido', 'ganho', 'recebeu'];
const FILLER = new Set(['de', 'do', 'da', 'no', 'na', 'com', 'em', 'pra', 'para', 'um', 'uma', 'reais', 'real', 'hoje']);
const CODE = /^[A-HJ-NP-Z2-9]{8}$/;

/** "35", "35,90", "1.200,50", "R$ 35" → centavos. `null` se não achar valor. */
export function parseAmount(text: string): { cents: number; rest: string } | null {
  const m = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i.exec(text);
  if (!m) return null;
  const raw = m[1]!;
  let normalized: string;
  if (raw.includes(',')) normalized = raw.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(raw)) normalized = raw.replace(/\./g, '');
  else normalized = raw.replace(',', '.');
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  if (cents < 1) return null;
  const rest = (text.slice(0, m.index) + ' ' + text.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
  return { cents, rest };
}

/** Entende mensagens como "gastei 35,90 no mercado", "recebi 250 aula da Marina ontem" ou só "35 padaria". */
export function parseMessage(textRaw: string, today: string): Command {
  const text = textRaw.trim().slice(0, 300);
  const t = normalizeText(text).replace(/^\//, '');

  const start = /^start(?:\s+(\S+))?$/.exec(t);
  if (start) return start[1] && CODE.test(start[1].toUpperCase()) ? { type: 'link', code: start[1].toUpperCase() } : { type: 'help' };
  const bare = text.replace(/\s/g, '').toUpperCase();
  if (CODE.test(bare) && /[A-Z]/.test(bare) && /[2-9]/.test(bare)) return { type: 'link', code: bare, bare: true };
  if (['ajuda', 'help', 'oi', 'ola', 'menu'].includes(t)) return { type: 'help' };
  if (['saldo', 'quanto tenho', 'meu saldo'].includes(t)) return { type: 'balance' };
  if (['resumo', 'mes', 'este mes', 'resumo do mes'].includes(t)) return { type: 'summary' };
  if (['desfazer', 'apagar', 'apagar ultimo', 'desfazer ultimo', 'errei'].includes(t)) return { type: 'undo' };

  let sign: 1 | -1 = -1;
  let words = normalizeText(text).split(' ');
  if (words[0] && /^[+-]/.test(words[0]) && words[0].length > 1) {
    sign = words[0].startsWith('+') ? 1 : -1;
    words[0] = words[0].slice(1);
  } else if (words[0] === '+' || words[0] === '-') {
    sign = words[0] === '+' ? 1 : -1;
    words = words.slice(1);
  }
  const first = words[0] ?? '';
  if (INCOME_WORDS.includes(first)) {
    sign = 1;
    words = words.slice(1);
  } else if (EXPENSE_WORDS.includes(first)) {
    sign = -1;
    words = words.slice(1);
  }
  let occurredOn = today;
  const joined = words.join(' ');
  const date = /\b(anteontem|ontem)\b/.exec(joined);
  let body = joined;
  if (date) {
    occurredOn = addDays(today, date[1] === 'ontem' ? -1 : -2);
    body = joined.replace(date[0], ' ');
  }
  const amount = parseAmount(body);
  if (!amount) return { type: 'unknown' };
  const parts = amount.rest.split(' ').filter(Boolean);
  while (parts[0] && FILLER.has(parts[0])) parts.shift();
  const description = parts.join(' ');
  return { type: 'entry', sign, cents: amount.cents, description: description ? description[0]!.toUpperCase() + description.slice(1) : '', occurredOn };
}
