import { useState } from 'react';
import { api, errorMessage, type Budget as BudgetData, type BudgetSuggestions } from '../api';
import { ErrorNote, limitClass, MonthNav, MoneyInput } from '../components';
import { currentMonth, formatBRL, parseBRL } from '../format';
import { useLoad } from '../hooks';

export function BudgetScreen() {
  const [month, setMonth] = useState(currentMonth());
  const [version, setVersion] = useState(0);
  const data = useLoad(() => api.get<BudgetData>(`/api/budget?month=${month}`), [month, version]);
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const reload = () => setVersion((v) => v + 1);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      await action();
      reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const save = (categoryId: string) => {
    const limitCents = parseBRL(value);
    if (!limitCents || limitCents <= 0) return setError('Informe o valor do limite.');
    return run(async () => {
      await api.put(`/api/budget/${categoryId}`, { limitCents });
      setEditing(null);
    });
  };

  const clear = (categoryId: string) =>
    run(async () => {
      await api.del(`/api/budget/${categoryId}`);
      setEditing(null);
    });

  const suggest = () =>
    run(async () => {
      const s = await api.get<BudgetSuggestions>('/api/budget/suggestions');
      const current = data.data?.categories ?? [];
      const todo = s.items.filter((i) => current.find((c) => c.categoryId === i.categoryId)?.limitCents == null);
      if (todo.length === 0) {
        setInfo(
          s.items.length === 0
            ? 'Ainda não há meses fechados com gastos para calcular uma média.'
            : 'Todas as categorias com gasto já têm limite.',
        );
        return;
      }
      for (const item of todo) await api.put(`/api/budget/${item.categoryId}`, { limitCents: item.avgCents });
      setInfo(`${todo.length} limite(s) criado(s) com base na média. Ajuste como quiser.`);
    });

  const d = data.data;
  const daily = d?.daily;
  const hasLimits = (d?.totalLimitCents ?? 0) > 0;

  return (
    <div className="finance-v2 planning-v2">
      <h2>Orçamento</h2>
      <p className="small muted">Limite mensal por categoria. O que entra na conta é definido em Mais, Como contar meu dinheiro.</p>
      <MonthNav month={month} onChange={setMonth} />
      <ErrorNote message={data.error ?? error} />
      {info && <p className="note">{info}</p>}

      {daily && (
        <section className={daily.availableTodayCents < 0 ? 'hero negative' : 'hero'}>
          <div className="hero-label">Hoje você pode gastar</div>
          <div className="hero-value">
            {daily.availableTodayCents < 0 ? `−${formatBRL(-daily.availableTodayCents)}` : formatBRL(daily.availableTodayCents)}
          </div>
          <div className="hero-sub">
            {daily.availableTodayCents < 0 ? 'Você passou da cota de hoje. ' : ''}
            Cota diária {formatBRL(daily.allowanceCents)} · {daily.daysLeft} dia(s) até o fim do mês ·{' '}
            {daily.remainingCents >= 0 ? `sobram ${formatBRL(daily.remainingCents)}` : `estourou ${formatBRL(-daily.remainingCents)}`} no mês
          </div>
        </section>
      )}

      {d && hasLimits && (
        <div className="finance-summary"><div className="dashboard-panel"><span className="small muted">Gasto no mês</span><strong>{formatBRL(d.spentCents)}</strong></div><div className="dashboard-panel"><span className="small muted">Limite total</span><strong>{formatBRL(d.totalLimitCents)}</strong></div></div>
      )}
      {d && !hasLimits && (
        <p className="muted">Defina limites nas categorias para ver quanto pode gastar por dia.</p>
      )}
      <button type="button" className="btn" disabled={busy} onClick={() => void suggest()}>
        Sugerir pela média dos últimos meses
      </button>

      <ul className="list finance-grid">
        {d?.categories.map((c) => {
          const over = c.limitCents !== null && c.spentCents > c.limitCents;
          return (
            <li key={c.categoryId} className="finance-tile">
              <button
                type="button"
                className="row" aria-expanded={editing === c.categoryId}
                onClick={() => {
                  setEditing(editing === c.categoryId ? null : c.categoryId);
                  setValue(c.limitCents ? String(c.limitCents / 100).replace('.', ',') : '');
                }}
              >
                <span className="grow">
                  <span>{c.name}</span>
                  <span className={over ? 'small danger' : 'small muted'}>
                    {c.limitCents === null
                      ? `Sem limite · gasto ${formatBRL(c.spentCents)}`
                      : over
                        ? `Passou ${formatBRL(c.spentCents - c.limitCents)} do limite de ${formatBRL(c.limitCents)}`
                        : `${formatBRL(c.spentCents)} de ${formatBRL(c.limitCents)}`}
                  </span>
                </span>
                {c.limitCents !== null && c.limitCents > 0 && (
                  <span className={`goal-pct${over ? ' over' : ''}`}>{Math.round((c.spentCents / c.limitCents) * 100)}%</span>
                )}
              </button>
              {c.limitCents !== null && (
                <div className="pad">
                  <div className={`progress ${limitClass(c.spentCents, c.limitCents)}`} role="presentation">
                    <span />
                  </div>
                </div>
              )}
              {editing === c.categoryId && (
                <form
                  className="pad stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void save(c.categoryId);
                  }}
                >
                  <label className="field">
                    Limite mensal (R$)
                    <MoneyInput value={value} onChange={setValue} placeholder="0,00" />
                  </label>
                  <div className="actions">
                    <button type="submit" className="btn primary" disabled={busy}>
                      Salvar
                    </button>
                    {c.limitCents !== null && (
                      <button type="button" className="link" disabled={busy} onClick={() => void clear(c.categoryId)}>
                        Remover limite
                      </button>
                    )}
                  </div>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {d && d.uncategorizedCents > 0 && (
        <p className="small muted">
          {formatBRL(d.uncategorizedCents)} em gastos sem categoria neste mês. Classifique no Início para entrarem na conta de cada
          categoria; eles já contam no total.
        </p>
      )}
    </div>
  );
}
