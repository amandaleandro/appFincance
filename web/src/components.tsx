import { monthLabel, shiftMonth } from './format';

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="monthnav">
      <button type="button" className="icon" aria-label="Mês anterior" onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <strong>{monthLabel(month)}</strong>
      <button type="button" className="icon" aria-label="Próximo mês" onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>
    </div>
  );
}

export function ErrorNote({ message }: { message?: string }) {
  return message ? (
    <p className="note danger" role="alert">
      {message}
    </p>
  ) : null;
}

/** Largura da barra em passos de 10%, porque a CSP não permite estilo inline. */
export const barClass = (done: number, total: number) =>
  `w${total > 0 ? Math.min(100, Math.max(0, Math.round((done / total) * 10) * 10)) : 0}`;
