import { useState } from 'react';
import { api, errorMessage, type RecurringSuggestion, type BalanceData, type GoalsData, type Report, type InvestmentsData, type OpenInstallment, type OpenInstallments } from '../api';
import { barClass, ErrorNote, MoneyInput } from '../components';
import { Bars, Donut, swatch } from '../charts';
import { dayMonth, formatBRL, parseBRL, lastDayOf, setValuesHidden, shortMonth, todayISO, valuesHidden } from '../format';
import { useLoad } from '../hooks';
import { phraseOfTheDay } from '../motivation';

const WINDOW_DAYS = 15;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return todayISO(d);
};

export function Dashboard({ version, onGo }: { version: number; onGo: (tab: 'installments' | 'more') => void }) {
  const bal = useLoad(() => api.get<BalanceData>('/api/balance'), [version]);
  const [editBal, setEditBal] = useState(false);
  const [balInput, setBalInput] = useState('');
  const [balNeg, setBalNeg] = useState(false);
  const [balBusy, setBalBusy] = useState(false);
  const [balError, setBalError] = useState<string>();
  async function saveBalance() {
    const cents = parseBRL(balInput);
    if (cents === null) return setBalError('Informe o saldo que aparece no app do seu banco.');
    setBalBusy(true);
    setBalError(undefined);
    try {
      await api.post('/api/balance', { balanceCents: balNeg ? -cents : cents });
      setEditBal(false);
      bal.reload();
    } catch (err) {
      setBalError(errorMessage(err));
    } finally {
      setBalBusy(false);
    }
  }
  const goals = useLoad(() => api.get<GoalsData>('/api/goals'), [version]);
  const invs = useLoad(() => api.get<InvestmentsData>('/api/investments'), [version]);
  const month = todayISO().slice(0, 7);
  const sixAgo = (() => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 6, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  })();
  const rep = useLoad(() => api.get<Report>(`/api/reports?from=${sixAgo}-01&to=${lastDayOf(month)}`), [version]);
  const sugg = useLoad(() => api.get<{ items: RecurringSuggestion[] }>('/api/recurring-suggestions'), [version]);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('dismissedRecurring') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const [createdMsg, setCreatedMsg] = useState<string>();
  const [suggError, setSuggError] = useState<string>();
  const [celebrated, setCelebrated] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('celebratedGoals') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const remember = (key: string, list: string[]) => {
    try {
      localStorage.setItem(key, JSON.stringify(list.slice(-200)));
    } catch {
      /* sem armazenamento */
    }
  };
  async function createRecurring(r: RecurringSuggestion) {
    setSuggError(undefined);
    const now = todayISO();
    const [y, m] = now.split('-').map(Number) as [number, number];
    const day = Math.min(r.day, 28);
    let first = `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (first <= now) {
      const d = new Date(Date.UTC(y, m, day));
      first = d.toISOString().slice(0, 10);
    }
    try {
      await api.post('/api/contracts', {
        name: r.name,
        direction: r.kind === 'income' ? 'receivable' : 'payable',
        categoryId: r.categoryId,
        schedule: { mode: 'equal', totalCents: r.amountCents * 12, count: 12, firstDueOn: first },
      });
      dismiss(r);
      setCreatedMsg(`“${r.name}” entrou na Agenda pelos próximos 12 meses.`);
    } catch (err) {
      setSuggError(errorMessage(err));
    }
  }
  const dismiss = (r: RecurringSuggestion) => {
    const next = [...dismissed, `${r.kind}|${r.name}`];
    setDismissed(next);
    remember('dismissedRecurring', next);
  };
  const open = useLoad(() => api.get<OpenInstallments>('/api/installments'), [version]);

  const today = todayISO();
  const limit = addDays(today, WINDOW_DAYS);
  const soon = (dir: 'payable' | 'receivable') =>
    (open.data?.items ?? []).filter((i) => i.direction === dir && i.dueOn <= limit);
  const toPay = soon('payable');
  const toReceive = soon('receivable');
  const sum = (l: OpenInstallment[]) => l.reduce((n, i) => n + i.amountCents, 0);

  const activeGoals = (goals.data?.items ?? []).filter((g) => g.status === 'active');
  const activeInvs = (invs.data?.items ?? []).filter((i) => i.status === 'active');
  const best = [...activeGoals].filter((g) => !g.reached).sort((a, b) => b.savedCents / b.targetCents - a.savedCents / a.targetCents)[0];

  const list = (items: OpenInstallment[], incoming: boolean) =>
    items.length === 0 ? (
      <p className="small muted pad">{incoming ? 'Nada para receber nos próximos dias.' : 'Nada para pagar nos próximos dias.'}</p>
    ) : (
      <ul className="list">
        {items.slice(0, 5).map((i) => (
          <li key={i.id}>
            <button type="button" className="row" onClick={() => onGo('installments')}>
              <span className="grow">
                <span>{i.name}</span>
                <span className={i.dueOn < today ? 'small danger' : 'small muted'}>
                  {i.dueOn < today ? 'venceu' : i.dueOn === today ? 'vence hoje' : 'vence'} {dayMonth(i.dueOn)}
                </span>
              </span>
              <span className={incoming ? 'amount in' : 'amount'}>{formatBRL(i.amountCents)}</span>
            </button>
          </li>
        ))}
        {items.length > 5 && <li className="small muted pad">e mais {items.length - 5} na Agenda</li>}
      </ul>
    );

  return (
    <>
      <section className="hero calm">
        <div className="between">
          <div className="hero-label">Para hoje</div>
          <button
            type="button"
            className="link"
            aria-label={valuesHidden() ? 'Mostrar valores' : 'Esconder valores'}
            onClick={() => setValuesHidden(!valuesHidden())}
          >
            {valuesHidden() ? 'Mostrar valores' : 'Esconder valores'}
          </button>
        </div>
        <p className="quote">{phraseOfTheDay()}</p>
        {best && (
          <div className="hero-sub">
            Você já guardou {formatBRL(best.savedCents)} para “{best.name}”.
          </div>
        )}
      </section>
      <ErrorNote message={goals.error ?? invs.error ?? open.error ?? bal.error} />

      <section className="card stack-tight">
        <div className="between">
          <span className="small muted">Saldo na conta</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              setEditBal((v) => !v);
              setBalInput('');
              setBalNeg(false);
              setBalError(undefined);
            }}
          >
            {editBal ? 'Cancelar' : 'Acertar saldo'}
          </button>
        </div>
        <strong className={`big${bal.data && bal.data.balanceCents < 0 ? ' danger' : ''}`}>{bal.data ? formatBRL(bal.data.balanceCents) : '…'}</strong>
        {!editBal && <span className="small muted">Soma o que você lançou ou importou. Se não bater com o banco, toque em “Acertar saldo”.</span>}
        {editBal && (
          <form
            className="stack-tight"
            onSubmit={(e) => {
              e.preventDefault();
              void saveBalance();
            }}
          >
            <label className="field">
              Saldo que aparece no seu banco hoje
              <MoneyInput value={balInput} onChange={setBalInput} autoFocus />
            </label>
            <label className="row static">
              <input type="checkbox" checked={balNeg} onChange={(e) => setBalNeg(e.target.checked)} />
              <span>Está negativo</span>
            </label>
            <ErrorNote message={balError} />
            <button type="submit" className="btn primary wide" disabled={balBusy}>
              Salvar saldo
            </button>
          </form>
        )}
      </section>

      {activeGoals.filter((g) => g.reached).map((g) => (
        <section key={g.id} className="party" role="status">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
            <span key={n} className="piece" />
          ))}
          <strong>Meta alcançada! 🎉</strong>
          <p>
            Você completou “{g.name}” com {formatBRL(g.savedCents)}. Parabéns!
          </p>
          {!celebrated.includes(g.id) && (
            <button
              type="button"
              className="link"
              onClick={() => {
                const next = [...celebrated, g.id];
                setCelebrated(next);
                remember('celebratedGoals', next);
              }}
            >
              Valeu!
            </button>
          )}
        </section>
      )).filter((_, i) => i < 2)}

      {createdMsg && <p className="small ok" role="status">{createdMsg}</p>}
      <ErrorNote message={suggError} />
      {(sugg.data?.items ?? [])
        .filter((r) => !dismissed.includes(`${r.kind}|${r.name}`))
        .slice(0, 2)
        .map((r) => (
          <section key={`${r.kind}|${r.name}`} className="card stack-tight">
            <strong>Parece que se repete</strong>
            <p className="small">
              “{r.name}” apareceu em {r.months} meses, por volta de {formatBRL(r.amountCents)}. Quer colocar na Agenda todo mês?
            </p>
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => void createRecurring(r)}>
                Colocar na Agenda
              </button>
              <button type="button" className="btn" onClick={() => dismiss(r)}>
                Agora não
              </button>
            </div>
          </section>
        ))}

      <div className="between">
        <h3 className="dash-h">A pagar (próx. {WINDOW_DAYS} dias)</h3>
        <strong>{formatBRL(sum(toPay))}</strong>
      </div>
      {list(toPay, false)}

      <div className="between">
        <h3 className="dash-h">A receber (próx. {WINDOW_DAYS} dias)</h3>
        <strong className="ok">{formatBRL(sum(toReceive))}</strong>
      </div>
      {list(toReceive, true)}

      {rep.data && rep.data.byMonth.some((m) => m.incomeCents > 0 || m.expenseCents > 0) && (
        <>
          <h3>Últimos meses</h3>
          <Bars data={rep.data.byMonth.map((m) => ({ label: shortMonth(m.month), a: m.incomeCents, b: m.expenseCents }))} />
          <p className="small muted">Verde: entrou · Vermelho: saiu</p>
        </>
      )}
      {rep.data && rep.data.expenseByCategory.length > 0 && (
        <>
          <h3>Onde foi o dinheiro</h3>
          <div className="chart-row">
            <Donut
              slices={rep.data.expenseByCategory.slice(0, 6).map((c) => ({ label: c.name, value: c.cents }))}
              center={formatBRL(rep.data.totals.expenseCents).replace(/R\$\s?/, '')}
            />
            <ul className="legend">
              {rep.data.expenseByCategory.slice(0, 6).map((c, i) => (
                <li key={c.name}>
                  <span className={`dot ${swatch(i)}`} /> {c.name}
                </li>
              ))}
            </ul>
          </div>
          <p className="small muted">Gastos dos últimos 6 meses.</p>
        </>
      )}

      <div className="between">
        <h3>Metas</h3>
        <button type="button" className="link" onClick={() => onGo('more')}>
          Ver todas
        </button>
      </div>
      {goals.data && activeGoals.length === 0 && <p className="small muted pad">Crie uma meta em Mais › Metas.</p>}
      <ul className="list">
        {activeGoals.slice(0, 4).map((g) => (
          <li key={g.id} className="pad stack-tight">
            <div className="between">
              <span>{g.name}</span>
              <span className="small muted">
                {Math.min(100, Math.round((g.savedCents / g.targetCents) * 100))}%
              </span>
            </div>
            <div className={`progress ${barClass(g.savedCents, g.targetCents)}`} role="presentation">
              <span />
            </div>
            <span className="small muted">
              {formatBRL(g.savedCents)} de {formatBRL(g.targetCents)}
              {g.reached ? ' · meta alcançada!' : g.monthlyNeededCents !== null ? ` · ${formatBRL(g.monthlyNeededCents)} por mês` : ' · prazo vencido'}
            </span>
          </li>
        ))}
      </ul>

      <div className="between">
        <h3>Investimentos</h3>
        <button type="button" className="link" onClick={() => onGo('more')}>
          Ver todos
        </button>
      </div>
      {invs.data && activeInvs.length === 0 && <p className="small muted pad">Cadastre em Mais › Investimentos.</p>}
      {activeInvs.length > 0 && invs.data && (
        <>
          <div className="flow two">
            <div className="flow-item">
              <span className="small muted">Valor total</span>
              <strong>{formatBRL(invs.data.total.valueCents)}</strong>
            </div>
            <div className="flow-item">
              <span className="small muted">Rendimento</span>
              <strong className={invs.data.total.valueCents - invs.data.total.investedCents >= 0 ? 'ok' : 'danger'}>
                {invs.data.total.valueCents - invs.data.total.investedCents >= 0 ? '+' : '−'}
                {formatBRL(Math.abs(invs.data.total.valueCents - invs.data.total.investedCents))}
              </strong>
            </div>
          </div>
          <ul className="list">
            {activeInvs.slice(0, 4).map((i) => (
              <li key={i.id} className="row static">
                <span className="grow">
                  <span>{i.name}</span>
                  {i.kind && <span className="small muted">{i.kind}</span>}
                </span>
                <span className="amount">{formatBRL(i.valueCents)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
