import { useState } from 'react';
import { api, errorMessage, type Budget, type RecurringSuggestion, type GoalsData, type Report, type InvestmentsData, type OpenInstallment, type OpenInstallments } from '../api';
import { isBusiness } from '../brand';
import { barClass, ErrorNote } from '../components';
import { BalanceCard } from './BalanceCard';
import { MonthFlow } from './MonthFlow';
import { Bars, Donut, swatch } from '../charts';
import { dayMonth, formatBRL, lastDayOf, setValuesHidden, shortMonth, todayISO, valuesHidden } from '../format';
import { useLoad } from '../hooks';
import { phraseOfTheDay } from '../motivation';

const WINDOW_DAYS = 15;

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return todayISO(d);
};

export function Dashboard({ version, onGo }: { version: number; onGo: (tab: 'installments' | 'more') => void }) {
  const goals = useLoad(() => api.get<GoalsData>('/api/goals'), [version]);
  const invs = useLoad(() => api.get<InvestmentsData>('/api/investments'), [version]);
  const month = todayISO().slice(0, 7);
  const sixAgo = (() => {
    const [y, m] = month.split('-').map(Number) as [number, number];
    const d = new Date(Date.UTC(y, m - 6, 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
  })();
  const rep = useLoad(() => api.get<Report>(`/api/reports?from=${sixAgo}-01&to=${lastDayOf(month)}`), [version]);
  const budget = useLoad(() => api.get<Budget>(`/api/budget?month=${month}`), [version]);
  const budgetAlerts = (budget.data?.categories ?? [])
    .filter((c) => c.limitCents && c.limitCents > 0 && c.spentCents >= c.limitCents * 0.8)
    .sort((a, b) => b.spentCents / (b.limitCents ?? 1) - a.spentCents / (a.limitCents ?? 1))
    .slice(0, 4);
  const sugg = useLoad(() => api.get<{ items: RecurringSuggestion[] }>('/api/recurring-suggestions'), [version]);
  const [dismissed, setDismissed] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('dismissedRecurring') ?? '[]') as string[];
    } catch {
      return [];
    }
  });
  const [more, setMore] = useState(false);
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
      setCreatedMsg(`“${r.name}” entrou nos Vencimentos pelos próximos 12 meses.`);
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
  const [stepsHidden, setStepsHidden] = useState(() => {
    try {
      return localStorage.getItem('stepsDismissed') === '1';
    } catch {
      return false;
    }
  });
  const dismissSteps = () => {
    setStepsHidden(true);
    try {
      localStorage.setItem('stepsDismissed', '1');
    } catch {
      /* sem armazenamento: some só nesta visita */
    }
  };
  const steps: { label: string; done: boolean; cta: string; go: 'installments' | 'more' }[] = [
    { label: 'Colocar seus gastos e ganhos (importe o extrato ou toque no +)', done: Boolean(rep.data?.byMonth.some((m) => m.incomeCents > 0 || m.expenseCents > 0)), cta: 'Importar', go: 'more' },
    { label: 'Cadastrar uma conta a pagar ou a receber', done: (open.data?.items.length ?? 0) > 0, cta: 'Abrir', go: 'installments' },
    { label: 'Criar uma meta (algo que você quer juntar)', done: (goals.data?.items.length ?? 0) > 0, cta: 'Criar', go: 'more' },
  ];
  const loadedAll = Boolean(rep.data && open.data && goals.data);
  const nextStep = steps.find((st) => !st.done);
  const showSteps = loadedAll && !stepsHidden && steps.some((st) => !st.done);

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
        {items.length > 5 && <li className="small muted pad">e mais {items.length - 5} em Vencimentos</li>}
      </ul>
    );

  return (
    <div className="dashboard-v2">
      <div className="dashboard-heading">
        <div>
          <h1>Visão geral</h1>
          {best && <p className="small muted">Guardado para “{best.name}”: {formatBRL(best.savedCents)}</p>}
        </div>
        <button type="button" className="btn" onClick={() => setValuesHidden(!valuesHidden())}>
          {valuesHidden() ? 'Mostrar valores' : 'Ocultar valores'}
        </button>
      </div>
      <ErrorNote message={goals.error ?? invs.error ?? open.error} />

      <div className="dashboard-overview">
        <BalanceCard version={version} />
        <MonthFlow month={month} version={version} />
      </div>
      {showSteps && nextStep && (
        <section className="card next-step">
          <div className="grow">
            <span className="small muted">Próximo passo</span>
            <strong>{nextStep.label}</strong>
          </div>
          <button type="button" className="btn primary" onClick={() => onGo(nextStep.go)}>
            {nextStep.cta}
          </button>
          <button type="button" className="link small" onClick={dismissSteps}>
            Esconder
          </button>
        </section>
      )}
      {budgetAlerts.length > 0 && (
        <section className="card stack-tight" role="status">
          <h3>Atenção no orçamento do mês</h3>
          <ul className="list">
            {budgetAlerts.map((c) => {
              const over = c.spentCents > (c.limitCents ?? 0);
              return (
                <li key={c.categoryId} className="row static">
                  <span className="grow">
                    <span>{c.name}</span>
                    <span className="small muted">
                      {formatBRL(c.spentCents)} de {formatBRL(c.limitCents ?? 0)} ({Math.round((c.spentCents / (c.limitCents ?? 1)) * 100)}%)
                    </span>
                  </span>
                  <span className={over ? 'danger amount' : 'amount'}>{over ? `estourou ${formatBRL(c.spentCents - (c.limitCents ?? 0))}` : 'quase no limite'}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}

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
              “{r.name}” apareceu em {r.months} meses, por volta de {formatBRL(r.amountCents)}. Quer colocar em Vencimentos todo mês?
            </p>
            <div className="actions">
              <button type="button" className="btn primary" onClick={() => void createRecurring(r)}>
                Colocar em Vencimentos
              </button>
              <button type="button" className="btn" onClick={() => dismiss(r)}>
                Agora não
              </button>
            </div>
          </section>
        ))}

      {(toPay.length > 0 || toReceive.length > 0) && (
        <div className="dashboard-pair">
          {toPay.length > 0 && (
            <section className="dashboard-panel">
              <div className="between">
                <h3>A pagar (próx. {WINDOW_DAYS} dias)</h3>
                <strong>{formatBRL(sum(toPay))}</strong>
              </div>
              {list(toPay, false)}
            </section>
          )}
          {toReceive.length > 0 && (
            <section className="dashboard-panel">
              <div className="between">
                <h3>A receber (próx. {WINDOW_DAYS} dias)</h3>
                <strong className="ok">{formatBRL(sum(toReceive))}</strong>
              </div>
              {list(toReceive, true)}
            </section>
          )}
        </div>
      )}

      <button type="button" className="btn wide more-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
        {more ? 'Ver menos' : 'Ver mais detalhes'}
      </button>
      {more && (
        <>
          <div className="dashboard-pair">
      {rep.data && rep.data.byMonth.some((m) => m.incomeCents > 0 || m.expenseCents > 0) && (
        <section className="dashboard-panel">
          <h3>Receitas e despesas</h3>
          <Bars data={rep.data.byMonth.map((m) => ({ label: shortMonth(m.month), a: m.incomeCents, b: m.expenseCents }))} />
          <p className="small muted">Verde: entrou · Vermelho: saiu</p>
        </section>
      )}
      {rep.data && rep.data.expenseByCategory.length > 0 && (
        <section className="dashboard-panel">
          <h3>Gastos por categoria</h3>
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
        </section>
      )}

          </div>
          <div className="dashboard-pair">
          {activeGoals.length > 0 && (
            <section className="dashboard-panel">
              <div className="between">
                <h3>Metas</h3>
                <button type="button" className="link" onClick={() => onGo('more')}>
                  Ver todas
                </button>
              </div>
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

            </section>
          )}
          {activeInvs.length > 0 && (
            <section className="dashboard-panel">
              <div className="between">
                <h3>Investimentos</h3>
                <button type="button" className="link" onClick={() => onGo('more')}>
                  Ver todos
                </button>
              </div>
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
            </section>
          )}
          </div>
        </>
      )}
      {!isBusiness() && <p className="small muted day-quote">{phraseOfTheDay()}</p>}
    </div>
  );
}
