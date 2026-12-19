import { useState } from 'react';
import { api, errorMessage, type Goal, type Investment } from '../api';
import { ErrorNote } from '../components';
import { dayMonth, formatBRL, parseBRL } from '../format';

const toInput = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');

/** Uma linha do histórico (aplicação, resgate ou aporte) com corrigir e apagar. */
function HistoryRow({
  label,
  cents,
  date,
  onSave,
  onDelete,
}: {
  label: string;
  cents: number;
  date: string;
  onSave: (body: { amountCents: number; date: string }) => Promise<void>;
  onDelete: () => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(toInput(cents));
  const [day, setDay] = useState(date);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  if (!editing) {
    return (
      <li>
        <button type="button" className="row" onClick={() => setEditing(true)} aria-label={`Corrigir ${label} de ${dayMonth(date)}`}>
          <span className="grow small">
            {label} · {dayMonth(date)}
          </span>
          <span className="small">{formatBRL(cents)}</span>
        </button>
      </li>
    );
  }
  return (
    <li className="pad stack">
      <ErrorNote message={error} />
      <label className="field">
        Valor
        <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="field">
        Data
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <div className="actions">
        <button
          type="button"
          className="btn primary"
          disabled={busy}
          onClick={() => {
            const c = parseBRL(amount);
            if (!c || c <= 0) return setError('Confira o valor.');
            void run(() => onSave({ amountCents: c, date: day }));
          }}
        >
          Salvar
        </button>
        <button type="button" className="link tiny" onClick={() => setEditing(false)}>
          Cancelar
        </button>
        <button
          type="button"
          className="link tiny"
          disabled={busy}
          onClick={() => {
            if (window.confirm('Apagar este registro?')) void run(onDelete);
          }}
        >
          Apagar
        </button>
      </div>
    </li>
  );
}

export function EditInvestment({ inv, onDone }: { inv: Investment; onDone: () => void }) {
  const [name, setName] = useState(inv.name);
  const [kind, setKind] = useState(inv.kind ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    try {
      await api.patch(`/api/investments/${inv.id}`, { name: name.trim(), kind: kind.trim() || null });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="pad stack">
      <ErrorNote message={error} />
      <form className="stack" onSubmit={save}>
        <label className="field">
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="field">
          Tipo
          <input value={kind} onChange={(e) => setKind(e.target.value)} maxLength={40} />
        </label>
        <button type="submit" className="btn primary wide" disabled={busy}>
          Salvar
        </button>
      </form>
      {inv.movements.length > 0 && (
        <>
          <strong className="small">Aplicações e resgates (toque para corrigir)</strong>
          <ul className="list">
            {inv.movements.map((m) => (
              <HistoryRow
                key={m.id}
                label={m.kind === 'deposit' ? 'Aplicou' : 'Resgatou'}
                cents={m.amountCents}
                date={m.movedOn}
                onSave={async (b) => {
                  await api.patch(`/api/investments/${inv.id}/movements/${m.id}`, { amountCents: b.amountCents, movedOn: b.date });
                  onDone();
                }}
                onDelete={async () => {
                  await api.del(`/api/investments/${inv.id}/movements/${m.id}`);
                  onDone();
                }}
              />
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="btn danger-btn"
        onClick={() => {
          if (!window.confirm(`Apagar "${inv.name}" e todo o histórico? Não tem volta.`)) return;
          void api
            .del(`/api/investments/${inv.id}`)
            .then(onDone)
            .catch((err) => setError(errorMessage(err)));
        }}
      >
        Apagar investimento
      </button>
    </div>
  );
}

export function EditGoal({ goal, onDone }: { goal: Goal; onDone: () => void }) {
  const [name, setName] = useState(goal.name);
  const [target, setTarget] = useState(toInput(goal.targetCents));
  const [date, setDate] = useState(goal.targetDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseBRL(target);
    if (!cents || cents <= 0) return setError('Confira o valor da meta.');
    setBusy(true);
    setError(undefined);
    try {
      await api.patch(`/api/goals/${goal.id}`, { name: name.trim(), targetCents: cents, targetDate: date });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="pad stack">
      <ErrorNote message={error} />
      <form className="stack" onSubmit={save}>
        <label className="field">
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        </label>
        <label className="field">
          Valor da meta
          <input inputMode="decimal" value={target} onChange={(e) => setTarget(e.target.value)} required />
        </label>
        <label className="field">
          Prazo
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <button type="submit" className="btn primary wide" disabled={busy}>
          Salvar
        </button>
      </form>
      {goal.contributions.length > 0 && (
        <>
          <strong className="small">O que você guardou (toque para corrigir)</strong>
          <ul className="list">
            {goal.contributions.map((c) => (
              <HistoryRow
                key={c.id}
                label="Guardou"
                cents={c.amountCents}
                date={c.contributedOn}
                onSave={async (b) => {
                  await api.patch(`/api/goals/${goal.id}/contributions/${c.id}`, { amountCents: b.amountCents, contributedOn: b.date });
                  onDone();
                }}
                onDelete={async () => {
                  await api.del(`/api/goals/${goal.id}/contributions/${c.id}`);
                  onDone();
                }}
              />
            ))}
          </ul>
        </>
      )}
      <button
        type="button"
        className="btn danger-btn"
        onClick={() => {
          if (!window.confirm(`Apagar a meta "${goal.name}" e os aportes? Não tem volta.`)) return;
          void api
            .del(`/api/goals/${goal.id}`)
            .then(onDone)
            .catch((err) => setError(errorMessage(err)));
        }}
      >
        Apagar meta
      </button>
    </div>
  );
}
