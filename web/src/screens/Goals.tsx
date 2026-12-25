import { useState } from 'react';
import { api, errorMessage, type Goal, type GoalsData } from '../api';
import { barClass, ErrorNote, Icon, MoneyInput } from '../components';
import { formatBRL, parseBRL, todayISO } from '../format';
import { useLoad } from '../hooks';
import { EditGoal } from './EditPanels';

const monthYear = (iso: string) => {
  const [y, m] = iso.split('-');
  return `${m}/${y}`;
};

export function Goals() {
  const [version, setVersion] = useState(0);
  const data = useLoad(() => api.get<GoalsData>('/api/goals'), [version]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const reload = () => setVersion((v) => v + 1);

  async function patch(id: string, body: Record<string, unknown>) {
    setError(undefined);
    try {
      await api.patch(`/api/goals/${id}`, body);
      reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const plan = data.data?.plan;
  const items = data.data?.items ?? [];
  const active = items.filter((g) => g.status === 'active');
  const archived = items.filter((g) => g.status === 'archived');

  return (
    <div className="finance-v2 planning-v2">
      <div className="between">
        <h2>Metas</h2>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Fechar' : 'Nova meta'}
        </button>
      </div>
      <ErrorNote message={data.error ?? error} />

      {adding && (
        <NewGoal
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}

      {plan && active.some((g) => !g.reached) && (
        <section className="hero calm">
          <div className="hero-label">Para cumprir tudo no prazo, guarde</div>
          <div className="hero-value mid">{formatBRL(plan.totalMonthlyNeededCents)} por mês</div>
          {plan.hasExpiredGoal && <p className="small">Há meta com prazo vencido. Ajuste a data ou arquive.</p>}
          <p className="small muted">
            {plan.averageSurplusCents === null
              ? 'Sem meses fechados com lançamentos para estimar sua sobra.'
              : plan.averageSurplusCents >= plan.totalMonthlyNeededCents
                ? `Sua sobra média é ${formatBRL(plan.averageSurplusCents)} por mês (últimos ${plan.basisMonths} ${plan.basisMonths === 1 ? 'mês' : 'meses'}): dá para cumprir.`
                : `Sua sobra média é ${formatBRL(plan.averageSurplusCents)} por mês (últimos ${plan.basisMonths} ${plan.basisMonths === 1 ? 'mês' : 'meses'}): faltam ${formatBRL(plan.totalMonthlyNeededCents - plan.averageSurplusCents)} por mês. Reduza gastos ou alongue os prazos.`}
          </p>
          <p className="small muted">“Sobra” é o que sobra do que você ganha depois de pagar tudo.</p>
        </section>
      )}

      {data.data && items.length === 0 && !adding && (
        <p className="muted">Nenhuma meta ainda. Uma meta é algo que você quer juntar (viagem, reserva…). Diga quanto e até quando, e o app mostra quanto guardar por mês.</p>
      )}

      {data.data && <div className="finance-summary"><div className="dashboard-panel"><span className="small muted">Metas alcançadas</span><strong>{active.filter(g => g.reached).length} de {active.length}</strong></div><div className="dashboard-panel"><span className="small muted">Falta guardar nas metas ativas</span><strong>{formatBRL(active.reduce((n,g) => n + Math.max(0,g.targetCents-g.savedCents),0))}</strong></div></div>}
      <ul className="list finance-grid">
        {active.map((g) => (
          <GoalRow key={g.id} goal={g} onChanged={reload} onArchive={() => patch(g.id, { status: 'archived' })} />
        ))}
      </ul>

      {archived.length > 0 && (
        <>
          <h3>Arquivadas</h3>
          <ul className="list">
            {archived.map((g) => (
              <li key={g.id} className="inactive">
                <div className="row static">
                  <span className="grow">
                    <span>{g.name}</span>
                    <span className="small muted">
                      {formatBRL(g.savedCents)} de {formatBRL(g.targetCents)}
                    </span>
                  </span>
                  <button type="button" className="link" onClick={() => void patch(g.id, { status: 'active' })}>
                    Reativar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function GoalRow({ goal: g, onChanged, onArchive }: { goal: Goal; onChanged: () => void; onArchive: () => void }) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function contribute() {
    const amountCents = parseBRL(amount);
    if (!amountCents || amountCents <= 0) return setError('Informe o valor.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/api/goals/${g.id}/contributions`, { amountCents, contributedOn: todayISO() });
      setAmount('');
      setOpen(false);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const pct = g.targetCents > 0 ? Math.min(100, Math.floor((g.savedCents / g.targetCents) * 100)) : 0;

  return (
    <li className="goal finance-tile">
      <div className="goal-top">
        <span className="goal-icon" aria-hidden="true">
          <Icon name="target" size={22} />
        </span>
        <span className="grow">
          <strong className="goal-name">{g.name}</strong>
          <span className="small muted">até {monthYear(g.targetDate)}</span>
        </span>
        <span className={`goal-pct${g.reached ? ' done' : ''}`}>{g.reached ? 'Alcançada' : `${pct}%`}</span>
      </div>
      <div className="goal-money">
        <strong>{formatBRL(g.savedCents)}</strong>
        <span className="muted"> de {formatBRL(g.targetCents)}</span>
      </div>
      <div className="pad">
        <div className={`progress ${barClass(g.savedCents, g.targetCents)}`} role="progressbar" aria-label={`Progresso de ${g.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
      <p className="goal-hint small muted">
        {g.reached
          ? 'Parabéns, você chegou lá!'
          : g.monthlyNeededCents === null
            ? 'Prazo vencido. Ajuste a data ou arquive.'
            : `Guarde ${formatBRL(g.monthlyNeededCents)} por mês, durante ${g.monthsLeft} ${g.monthsLeft === 1 ? 'mês' : 'meses'}. Neste mês: ${formatBRL(g.contributedThisMonthCents)}.`}
      </p>
      <ErrorNote message={error} />
      {open ? (
        <form
          className="pad stack"
          onSubmit={(e) => {
            e.preventDefault();
            void contribute();
          }}
        >
          <label className="field">
            Quanto guardou (R$)
            <MoneyInput value={amount} onChange={setAmount} placeholder="0,00" autoFocus />
          </label>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={busy}>
              Guardei
            </button>
            <button type="button" className="link" onClick={() => setOpen(false)}>
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <div className="pad actions">
          {!g.reached && (
            <button type="button" className="btn" onClick={() => setOpen(true)}>
              Guardei
            </button>
          )}
          <button type="button" className="link" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Fechar edição' : 'Editar'}
          </button>
          <button type="button" className="link" onClick={onArchive}>
            Arquivar
          </button>
        </div>
      )}
      {editing && !open && <EditGoal goal={g} onDone={onChanged} />}
    </li>
  );
}

function NewGoal({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save() {
    const targetCents = parseBRL(target);
    if (!targetCents || targetCents <= 0) return setError('Informe o valor da meta.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/goals', { name: name.trim(), targetCents, targetDate: date });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="field">
        Meta
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Reserva de emergência" />
      </label>
      <div className="grid2">
        <label className="field">
          Valor (R$)
          <MoneyInput value={target} onChange={setTarget} placeholder="0,00" required />
        </label>
        <label className="field">
          Até quando
          <input type="date" value={date} min={todayISO()} onChange={(e) => setDate(e.target.value)} required />
        </label>
      </div>
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Criar meta'}
      </button>
    </form>
  );
}
