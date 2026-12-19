import { useState } from 'react';
import { api, errorMessage, type Budget, type Category, type Summary, type Tx, type Wallet } from '../api';
import { ErrorNote, MonthNav } from '../components';
import { currentMonth, dayMonth, formatBRL } from '../format';
import { useLoad } from '../hooks';

interface Props {
  month: string;
  onMonth: (m: string) => void;
  version: number;
  wallets: Wallet[];
  categories: Category[];
  onChanged: () => void;
}

export function Home({ month, onMonth, version, wallets, categories, onChanged }: Props) {
  const summary = useLoad(() => api.get<Summary>(`/api/summary?month=${month}`), [month, version]);
  const txs = useLoad(() => api.get<{ items: Tx[] }>(`/api/transactions?month=${month}`), [month, version]);
  const budget = useLoad(() => api.get<Budget>(`/api/budget?month=${currentMonth()}`), [version]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  const walletName = (id: string) => wallets.find((w) => w.id === id)?.name ?? '';
  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name;

  async function update(id: string, body: { categoryId?: string | null; walletId?: string }) {
    setError(undefined);
    try {
      await api.patch(`/api/transactions/${id}`, body);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function remove(id: string) {
    setError(undefined);
    try {
      await api.del(`/api/transactions/${id}`);
      setOpenId(null);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const s = summary.data;
  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <ErrorNote message={summary.error ?? txs.error ?? error} />

      {s?.wallets.map((w) => (
        <section className="card" key={w.id}>
          <div className="muted">{w.name}</div>
          <div className="big">{formatBRL(w.balanceCents)}</div>
          <div className="muted small">
            Entrou {formatBRL(w.incomeMonthCents)} · Saiu {formatBRL(w.expenseMonthCents)} no mês
          </div>
        </section>
      ))}

      {budget.data?.daily && (
        <section className="card">
          <div className="muted">Hoje você pode gastar</div>
          <div className={budget.data.daily.availableTodayCents < 0 ? 'big danger' : 'big'}>
            {budget.data.daily.availableTodayCents < 0
              ? `−${formatBRL(-budget.data.daily.availableTodayCents)}`
              : formatBRL(budget.data.daily.availableTodayCents)}
          </div>
          <div className="muted small">Pelo orçamento da carteira Pessoal</div>
        </section>
      )}

      {s && (
        <section className="card">
          <div className="muted">Cobranças</div>
          <div className="grid3">
            <div>
              <div className="small muted">A receber</div>
              <strong>{formatBRL(s.charges.toReceiveCents)}</strong>
            </div>
            <div>
              <div className="small muted">Atrasado</div>
              <strong className={s.charges.overdueCents > 0 ? 'danger' : ''}>{formatBRL(s.charges.overdueCents)}</strong>
              {s.charges.overdueCount > 0 && <div className="small muted">{s.charges.overdueCount} cobr.</div>}
            </div>
            <div>
              <div className="small muted">Recebido</div>
              <strong className="ok">{formatBRL(s.charges.receivedCents)}</strong>
            </div>
          </div>
        </section>
      )}

      <h2>Lançamentos</h2>
      {txs.data && txs.data.items.length === 0 && <p className="muted">Nada lançado neste mês. Toque em + para começar.</p>}
      <ul className="list">
        {txs.data?.items.map((t) => (
          <li key={t.id}>
            <button type="button" className="row" onClick={() => setOpenId(openId === t.id ? null : t.id)}>
              <span className="date">{dayMonth(t.occurredOn)}</span>
              <span className="grow">
                <span>{t.description || categoryName(t.categoryId) || (t.kind === 'income' ? 'Entrada' : 'Saída')}</span>
                <span className="small muted">
                  {[categoryName(t.categoryId), walletName(t.walletId)].filter(Boolean).join(' · ')}
                </span>
              </span>
              <span className={t.kind === 'income' ? 'ok amount' : 'amount'}>
                {t.kind === 'income' ? '+' : '−'} {formatBRL(t.amountCents)}
              </span>
            </button>
            {openId === t.id && (
              <div className="pad stack">
                <label className="field">
                  Carteira
                  <select
                    value={t.walletId}
                    disabled={t.source === 'charge' || t.source === 'installment'}
                    onChange={(e) => update(t.id, { walletId: e.target.value })}
                  >
                    {wallets.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Categoria
                  <select value={t.categoryId ?? ''} onChange={(e) => update(t.id, { categoryId: e.target.value || null })}>
                    <option value="">Sem categoria</option>
                    {categories
                      .filter((c) => c.kind === t.kind)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                  </select>
                </label>
                {t.source === 'charge' && (
                  <p className="small muted">Veio de uma cobrança paga. Para desfazer, cancele a cobrança.</p>
                )}
                {t.source === 'installment' && (
                  <p className="small muted">Veio de uma parcela de contrato. Para desfazer, cancele a parcela.</p>
                )}
                {t.source !== 'charge' && t.source !== 'installment' && (
                  <button type="button" className="btn danger-btn" onClick={() => remove(t.id)}>
                    Apagar lançamento
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
