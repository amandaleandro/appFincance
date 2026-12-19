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
