import { addMonths } from './dates.js';

const pad = (n: number) => String(n).padStart(2, '0');
const at = (monthStart: string, day: number) => `${monthStart.slice(0, 7)}-${pad(day)}`;
const first = (date: string) => `${date.slice(0, 7)}-01`;

export interface Cycle {
  /** Último fechamento (as compras depois dele estão na fatura aberta). */
  lastClosing: string;
  /** Próximo fechamento (último dia da fatura aberta). */
  nextClosing: string;
  /** Vencimento da fatura que já fechou. */
  closedDue: string;
  /** Vencimento da fatura aberta. */
  openDue: string;
}

/** Ciclo do cartão em `today`. Compras até o dia do fechamento (inclusive) entram na fatura que fecha nele. Dias vão de 1 a 28. */
export function cardCycle(today: string, closingDay: number, dueDay: number): Cycle {
  const thisMonth = first(today);
  const closeThis = at(thisMonth, closingDay);
  // hoje ainda é a fatura que fecha neste mês? (today <= closeThis)
  const nextClosing = today <= closeThis ? closeThis : at(addMonths(thisMonth, 1), closingDay);
  const lastClosing = today <= closeThis ? at(addMonths(thisMonth, -1), closingDay) : closeThis;
  // vence no 1º dia `dueDay` depois do fechamento
  const dueAfter = (closing: string) => {
    const same = at(first(closing), dueDay);
    return same > closing ? same : at(addMonths(first(closing), 1), dueDay);
  };
  return { lastClosing, nextClosing, closedDue: dueAfter(lastClosing), openDue: dueAfter(nextClosing) };
}
