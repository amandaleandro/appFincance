import { api, type AccountsData, type Summary } from '../api';
import { formatBRL, monthLabel } from '../format';
import { useLoad } from '../hooks';

/** Quanto entrou, quanto saiu e quanto sobrou no mês, no total e (com mais de uma conta) por conta. */
export function MonthFlow({ month, version, byAccountOnly = false }: { month: string; version: number; byAccountOnly?: boolean }) {
  const sum = useLoad(() => api.get<Summary>(`/api/summary?month=${month}`), [month, version]);
  const acc = useLoad(() => api.get<AccountsData>('/api/accounts'), [version]);
  const flows = new Map((sum.data?.wallets ?? []).map((w) => [w.id, w]));
  const accounts = acc.data?.items ?? [];
  const rows = accounts.map((a) => ({ id: a.id, name: a.name, inC: flows.get(a.id)?.incomeMonthCents ?? 0, outC: flows.get(a.id)?.expenseMonthCents ?? 0 }));
  const inTotal = rows.reduce((n, r) => n + r.inC, 0);
  const outTotal = rows.reduce((n, r) => n + r.outC, 0);
  const left = inTotal - outTotal;
  const showRows = rows.length > 1;
  if (!sum.data || !acc.data) return null;
  if (byAccountOnly && !showRows) return null;

  return (
    <section className="card stack-tight">
      {!byAccountOnly && (
        <>
          <span className="small muted">Em {monthLabel(month)}</span>
          <div className="month-left">
            <span className="small muted">{left < 0 ? 'Faltou' : 'Sobrou'} neste mês</span>
            <strong className={left < 0 ? 'danger' : 'ok'}>{formatBRL(Math.abs(left))}</strong>
          </div>
          <div className="month-split">
            <div>
              <div className="small muted">Entrou</div>
              <strong className="ok">{formatBRL(inTotal)}</strong>
            </div>
            <div>
              <div className="small muted">Saiu</div>
              <strong>{formatBRL(outTotal)}</strong>
            </div>
          </div>
          <span className="small muted">“Saiu” inclui o cartão. Passar dinheiro entre suas contas não conta.</span>
        </>
      )}
      {showRows && (
        <ul className="plain stack-tight">
          {byAccountOnly && <li className="small muted">Por conta em {monthLabel(month)}</li>}
          {rows
            .filter((r) => r.inC > 0 || r.outC > 0)
            .map((r) => (
              <li key={r.id} className="between">
                <span>{r.name}</span>
                <span className="small">
                  <span className="ok">+{formatBRL(r.inC)}</span> · −{formatBRL(r.outC)}
                </span>
              </li>
            ))}
        </ul>
      )}
    </section>
  );
}
