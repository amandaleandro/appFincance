import { useState } from 'react';
import { api, errorMessage, type Budget, type Category, type Summary, type Tx, type Wallet } from '../api';
import { ErrorNote, Icon, MonthNav } from '../components';
import { currentMonth, dayMonth, formatBRL } from '../format';
import { useLoad } from '../hooks';

interface Props {
  onGo: (tab: 'charges' | 'contracts') => void;
  month: string;
  onMonth: (m: string) => void;
  version: number;
  wallets: Wallet[];
  categories: Category[];
  onChanged: () => void;
}

export function Home({ onGo, month, onMonth, version, wallets, categories, onChanged }: Props) {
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
  const totalIncome = s?.wallets.reduce((n, w) => n + w.incomeMonthCents, 0) ?? 0;
  const totalExpense = s?.wallets.reduce((n, w) => n + w.expenseMonthCents, 0) ?? 0;
  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <ErrorNote message={summary.error ?? txs.error ?? error} />

      {budget.data?.daily ? (
        <section className="hero">
          <div className="hero-label">Hoje você pode gastar</div>
          <div className="hero-value">
            {budget.data.daily.availableTodayCents < 0
              ? `−${formatBRL(-budget.data.daily.availableTodayCents)}`
              : formatBRL(budget.data.daily.availableTodayCents)}
          </div>
          <div className="hero-sub">
            {budget.data.daily.availableTodayCents < 0 ? 'Você passou do limite de hoje.' : 'Pelo orçamento do mês.'}
          </div>
        </section>
      ) : (
        <section className="hero">
          <div className="hero-label">Saldo do mês</div>
          <div className="hero-value">{formatBRL(totalIncome - totalExpense)}</div>
          <div className="hero-sub">Defina limites em Mais › Orçamento para ver quanto pode gastar por dia.</div>
        </section>
      )}

      {s && (
        <div className="flow">
          <div className="flow-item">
            <span className="flow-icon tone-in">
              <Icon name="down" size={16} />
            </span>
            <span className="small muted">Entrou</span>
            <strong className="ok">{formatBRL(totalIncome)}</strong>
          </div>
          <div className="flow-item">
            <span className="flow-icon tone-out">
              <Icon name="up" size={16} />
            </span>
            <span className="small muted">Saiu</span>
            <strong>{formatBRL(totalExpense)}</strong>
          </div>
          <div className="flow-item">
            <span className="flow-icon tone-net">
              <Icon name="wallet" size={16} />
            </span>
            <span className="small muted">Sobrou</span>
            <strong className={totalIncome - totalExpense < 0 ? 'danger' : ''}>{formatBRL(totalIncome - totalExpense)}</strong>
          </div>
        </div>
      )}

      {s && s.charges.overdueCount > 0 && (
        <button type="button" className="alert-card" onClick={() => onGo('charges')}>
          <span className="alert-icon">
            <Icon name="alert" size={20} />
          </span>
          <span className="grow">
            <strong>
              {s.charges.overdueCount} {s.charges.overdueCount === 1 ? 'cobrança atrasada' : 'cobranças atrasadas'}
            </strong>
            <span className="small muted">{formatBRL(s.charges.overdueCents)} para cobrar</span>
          </span>
          <Icon name="chevron" size={18} />
        </button>
      )}

      {s && (
        <section className="card">
          <div className="between">
            <strong>Cobranças do mês</strong>
          </div>
          <div className="grid3">
            <div>
              <div className="small muted">A receber</div>
              <strong>{formatBRL(s.charges.toReceiveCents)}</strong>
            </div>
            <div>
              <div className="small muted">Atrasado</div>
              <strong className={s.charges.overdueCents > 0 ? 'danger' : ''}>{formatBRL(s.charges.overdueCents)}</strong>
            </div>
            <div>
              <div className="small muted">Recebido</div>
              <strong className="ok">{formatBRL(s.charges.receivedCents)}</strong>
            </div>
          </div>
        </section>
      )}

      {s && s.wallets.length > 1 && (
        <div className="wallets">
          {s.wallets.map((w) => (
            <span className="wallet-chip" key={w.id}>
              <span className="muted small">{w.name}</span>
              <strong>{formatBRL(w.balanceCents)}</strong>
            </span>
          ))}
        </div>
      )}

      <h2>Lançamentos</h2>
      {txs.data && txs.data.items.length === 0 && (
        <div className="empty">
          <p>Nada lançado neste mês.</p>
          <p className="small muted">Toque no + para registrar uma entrada ou um gasto.</p>
        </div>
      )}
      <ul className="list">
        {txs.data?.items.map((t) => (
          <li key={t.id}>
            <button type="button" className="row" onClick={() => setOpenId(openId === t.id ? null : t.id)}>
              <span className={t.kind === 'income' ? 'badge tone-in' : 'badge tone-out'}>
                <Icon name={t.kind === 'income' ? 'down' : 'up'} size={18} />
              </span>
              <span className="grow">
                <span>{t.description || categoryName(t.categoryId) || (t.kind === 'income' ? 'Entrada' : 'Saída')}</span>
                <span className="small muted">
                  {[dayMonth(t.occurredOn), categoryName(t.categoryId), walletName(t.walletId)].filter(Boolean).join(' · ')}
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
