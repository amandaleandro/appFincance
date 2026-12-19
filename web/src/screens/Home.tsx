import { useState } from 'react';
import { api, errorMessage, type Budget, type Category, type OpenInstallments, type Summary, type Tx, type Wallet } from '../api';
import { ErrorNote, Icon, MonthNav } from '../components';
import { currentMonth, dayMonth, formatBRL } from '../format';
import { useLoad } from '../hooks';

interface Props {
  onGo: (tab: 'installments') => void;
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
  const open = useLoad(() => api.get<OpenInstallments>('/api/installments'), [version]);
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
  const overduePay = (open.data?.items ?? []).filter((i) => i.overdue);
  const overdueOut = overduePay.filter((i) => i.direction === 'payable').reduce((n, i) => n + i.amountCents, 0);
  const overdueIn = overduePay.filter((i) => i.direction === 'receivable').reduce((n, i) => n + i.amountCents, 0);
  const totalIncome = s?.wallets.reduce((n, w) => n + w.incomeMonthCents, 0) ?? 0;
  const totalExpense = s?.wallets.reduce((n, w) => n + w.expenseMonthCents, 0) ?? 0;
  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <ErrorNote message={summary.error ?? txs.error ?? error} />

      <section className={totalIncome - totalExpense < 0 ? 'hero negative' : 'hero'}>
        <div className="hero-label">{totalIncome - totalExpense < 0 ? 'Faltou no mês' : 'Sobrou no mês'}</div>
        <div className="hero-value">{formatBRL(Math.abs(totalIncome - totalExpense))}</div>
        <div className="hero-split">
          <div>
            <span className="hero-dot in-dot" />
            <span className="hero-sub">Entrou</span>
            <strong>{formatBRL(totalIncome)}</strong>
          </div>
          <div>
            <span className="hero-dot out-dot" />
            <span className="hero-sub">Saiu</span>
            <strong>{formatBRL(totalExpense)}</strong>
          </div>
        </div>
      </section>

      {budget.data?.daily && (
        <p className="today-line">
          Hoje você pode gastar{' '}
          <strong className={budget.data.daily.availableTodayCents < 0 ? 'danger' : ''}>
            {budget.data.daily.availableTodayCents < 0
              ? `−${formatBRL(-budget.data.daily.availableTodayCents)}`
              : formatBRL(budget.data.daily.availableTodayCents)}
          </strong>
        </p>
      )}

      {overduePay.length > 0 && (
        <button type="button" className="alert-card" onClick={() => onGo('installments')}>
          <span className="alert-icon">
            <Icon name="alert" size={20} />
          </span>
          <span className="grow">
            <strong>
              {overduePay.length} {overduePay.length === 1 ? 'item atrasado' : 'itens atrasados'}
            </strong>
            <span className="small muted">
              {[overdueOut > 0 && `${formatBRL(overdueOut)} para pagar`, overdueIn > 0 && `${formatBRL(overdueIn)} para receber`].filter(Boolean).join(' · ')}
            </span>
          </span>
          <Icon name="chevron" size={18} />
        </button>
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
