const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** Centavos (inteiro) para "R$ 1.234,56". O app nunca usa ponto flutuante para dinheiro. */
export const formatBRL = (cents: number): string => (hidden ? 'R$ •••••' : brl.format(cents / 100));

// "Esconder valores": fica só neste aparelho; útil para abrir o app perto de outras pessoas.
let hidden = false;
try {
  hidden = localStorage.getItem('hideValues') === '1';
} catch {
  /* sem armazenamento: valores aparecem */
}
const listeners = new Set<() => void>();
export const valuesHidden = () => hidden;
export const subscribeHidden = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
export function setValuesHidden(v: boolean) {
  hidden = v;
  try {
    localStorage.setItem('hideValues', v ? '1' : '0');
  } catch {
    /* ignora */
  }
  listeners.forEach((fn) => fn());
}

/** Texto digitado ("1.234,56", "12,5", "12.50") para centavos. `null` se inválido ou zero. */
export function parseBRL(input: string): number | null {
  let s = input.replace(/[^\d.,]/g, '');
  if (!s) return null;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (s.includes('.')) {
    const decimals = s.length - s.lastIndexOf('.') - 1;
    const dots = s.split('.').length - 1;
    if (decimals > 2 || dots > 1) s = s.replace(/\./g, ''); // ponto como milhar
  }
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  const cents = Math.round(value * 100);
  return cents > 0 ? cents : null;
}

const pad = (n: number) => String(n).padStart(2, '0');

export function currentMonth(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const label = new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function todayISO(now = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** "2026-12-05" para "05/12". */
export function dayMonth(iso: string): string {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

/** Link do WhatsApp com a mensagem pronta. `null` se o telefone não parecer válido. */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (digits.length < 10) return null;
  const withCountry = digits.startsWith('55') && digits.length >= 12 ? digits : `55${digits}`;
  return `https://wa.me/${withCountry}?text=${encodeURIComponent(text)}`;
}

const money = new Intl.NumberFormat('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Máscara de valor: só os dígitos contam e os dois últimos são os centavos
 * ("1000000" vira "10.000,00"). Assim dá para digitar valor grande no teclado numérico do iPhone.
 */
export function maskMoney(raw: string): string {
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, 11);
  if (!digits) return '';
  return money.format(Number(digits) / 100);
}

/** Último dia do mês (YYYY-MM -> YYYY-MM-DD). */
export function lastDayOf(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${pad(new Date(y, m, 0).getDate())}`;
}

/** "dez" a partir de YYYY-MM, para o eixo dos gráficos. */
export function shortMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(y, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '');
}

const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** "Hoje", "Ontem" ou "sex, 05 dez" para agrupar a lista por dia. */
export function dayLabel(iso: string, now: Date = new Date()): string {
  if (iso === isoLocal(now)) return 'Hoje';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (iso === isoLocal(y)) return 'Ontem';
  const [yy, mm, dd] = iso.split('-').map(Number) as [number, number, number];
  const d = new Date(yy, mm - 1, dd);
  return `${WEEK[d.getDay()]}, ${String(dd).padStart(2, '0')} ${MONTHS[mm - 1]}`;
}

/** Quantos dias faltam para a data (negativo se já passou), no calendário local. */
export function daysFromToday(iso: string, now: Date = new Date()): number {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const a = Date.UTC(y, m - 1, d);
  const b = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((a - b) / 86_400_000);
}

/** "hoje", "amanhã", "em 3 dias", "atrasou 2 dias". */
export function dueLabel(days: number): string {
  if (days === 0) return 'hoje';
  if (days === 1) return 'amanhã';
  if (days === -1) return 'atrasou 1 dia';
  if (days < 0) return `atrasou ${-days} dias`;
  return `em ${days} dias`;
}
