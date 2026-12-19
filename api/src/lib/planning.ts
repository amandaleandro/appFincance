
/** Dias que faltam no mês, contando hoje. `today` = YYYY-MM-DD. */
export function daysLeftInMonth(today: string): number {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}

export interface DailyBudget {
  daysLeft: number;
  allowanceCents: number;
  spentTodayCents: number;
  availableTodayCents: number;
  remainingCents: number;
}

/**
 * "Posso gastar hoje": o que sobra do limite do mês, sem contar hoje, dividido pelos dias que faltam (hoje incluso).
 * `availableTodayCents` fica negativo quando ela já passou da cota de hoje.
 */
export function dailyBudget(input: {
  totalLimitCents: number;
  spentMonthCents: number;
  spentBeforeTodayCents: number;
  spentTodayCents: number;
  today: string;
}): DailyBudget {
  const daysLeft = daysLeftInMonth(input.today);
  const allowanceCents = Math.floor(Math.max(0, input.totalLimitCents - input.spentBeforeTodayCents) / daysLeft);
  return {
    daysLeft,
    allowanceCents,
    spentTodayCents: input.spentTodayCents,
    availableTodayCents: allowanceCents - input.spentTodayCents,
    remainingCents: input.totalLimitCents - input.spentMonthCents,
  };
}

/** Meses em que ainda dá para guardar, contando o atual; 0 se o prazo já passou. */
export function monthsLeft(today: string, targetDate: string): number {
  if (targetDate < today) return 0;
  const [cy, cm] = today.split('-').map(Number) as [number, number];
  const [ty, tm] = targetDate.split('-').map(Number) as [number, number];
  return ty * 12 + tm - (cy * 12 + cm) + 1;
}

/** Quanto guardar por mês para chegar na meta. `null` se não há prazo (vencida). */
export function monthlyNeeded(remainingCents: number, months: number): number | null {
  if (remainingCents <= 0) return 0;
  if (months <= 0) return null;
  return Math.ceil(remainingCents / months);
}

