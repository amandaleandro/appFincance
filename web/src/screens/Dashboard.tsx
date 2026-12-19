import { api, type GoalsData, type InvestmentsData, type OpenInstallment, type OpenInstallments } from '../api';
import { barClass, ErrorNote } from '../components';
import { dayMonth, formatBRL, todayISO } from '../format';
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
        <div className="hero-label">Para hoje</div>
        <p className="quote">{phraseOfTheDay()}</p>
        {best && (
          <div className="hero-sub">
            Você já guardou {formatBRL(best.savedCents)} para “{best.name}”.
          </div>
        )}
      </section>
      <ErrorNote message={goals.error ?? invs.error ?? open.error} />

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
