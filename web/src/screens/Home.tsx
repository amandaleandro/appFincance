import { EditTx } from './EditTx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errorMessage, type Budget, type Category, type OpenInstallments, type Summary, type Tx, type Wallet } from '../api';
import { categoryColor } from '../charts';
import { BalanceCard } from './BalanceCard';
import { MonthFlow } from './MonthFlow';
import { ErrorNote, Icon, MonthNav } from '../components';
import { currentMonth, dayLabel, formatBRL } from '../format';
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
  const [kindFilter, setKindFilter] = useState<'all' | 'income' | 'expense'>('all');
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const searching = debounced.length >= 2;
  const found = useLoad(() => (searching ? api.get<{ items: Tx[] }>(`/api/transactions/search?q=${encodeURIComponent(debounced)}`) : Promise.resolve({ items: [] as Tx[] })), [debounced, version]);
  const open = useLoad(() => api.get<OpenInstallments>('/api/installments'), [version]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  const categoryName = (id: string | null) => categories.find((c) => c.id === id)?.name;
  const rootName = (id: string | null) => {
    const c = categories.find((x) => x.id === id);
    return (c?.parentId ? categories.find((x) => x.id === c.parentId) : c)?.name;
  };

  // Apagar com "Desfazer": o lançamento some da lista na hora, mas só é apagado de verdade depois de alguns segundos.
  const [hidden, setHidden] = useState<string[]>([]);
  const [undoId, setUndoId] = useState<string | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const commit = useCallback(
    async (id: string) => {
      timers.current.delete(id);
      try {
        await api.del(`/api/transactions/${id}`);
        onChanged();
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setHidden((h) => h.filter((x) => x !== id));
        setUndoId((u) => (u === id ? null : u));
      }
    },
    [onChanged],
  );

  useEffect(() => {
    const map = timers.current;
    // Se a pessoa sair da tela ou fechar o app, o que ela mandou apagar é apagado na hora.
    const flush = () => {
      for (const [id, t] of map) {
        clearTimeout(t);
        void api.del(`/api/transactions/${id}`).catch(() => undefined);
      }
      map.clear();
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  function remove(id: string) {
    setError(undefined);
    setOpenId(null);
    setHidden((h) => [...h, id]);
    setUndoId(id);
    timers.current.set(
      id,
      setTimeout(() => void commit(id), 6000),
    );
  }

  function undo() {
    if (!undoId) return;
    const t = timers.current.get(undoId);
    if (t) clearTimeout(t);
    timers.current.delete(undoId);
    setHidden((h) => h.filter((x) => x !== undoId));
    setUndoId(null);
  }

  const visible = ((searching ? found.data?.items : txs.data?.items) ?? []).filter((t) => !hidden.includes(t.id) && (kindFilter === 'all' || t.kind === kindFilter));
  const groups: [string, Tx[]][] = [];
  for (const t of visible) {
    const last = groups[groups.length - 1];
    if (last && last[0] === t.occurredOn) last[1].push(t);
    else groups.push([t.occurredOn, [t]]);
  }

  const s = summary.data;
  const overduePay = (open.data?.items ?? []).filter((i) => i.overdue);
  const overdueOut = overduePay.filter((i) => i.direction === 'payable').reduce((n, i) => n + i.amountCents, 0);
  const overdueIn = overduePay.filter((i) => i.direction === 'receivable').reduce((n, i) => n + i.amountCents, 0);
  const totalIncome = s?.wallets.reduce((n, w) => n + w.incomeMonthCents, 0) ?? 0;
  const totalExpense = s?.wallets.reduce((n, w) => n + w.expenseMonthCents, 0) ?? 0;
  return (
    <div className="transactions-v2">
      <div className="dashboard-heading"><div><h1>Movimentações</h1><p className="muted">Veja o que entrou e saiu do seu dinheiro.</p></div></div>
      <BalanceCard version={version} />
      <MonthNav month={month} onChange={onMonth} />
      <ErrorNote message={summary.error ?? txs.error ?? error} />

      <section className={totalIncome - totalExpense < 0 ? 'hero month negative' : 'hero month'}>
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

      <MonthFlow month={month} version={version} byAccountOnly />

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

      <section className="transaction-toolbar">
      <h2>Lançamentos</h2>
      <input
        type="search"
        className="search"
        placeholder="Buscar (ex.: padaria, mercado)"
        aria-label="Buscar lançamentos"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        maxLength={60}
      />
      <div className="seg transaction-filters" role="group" aria-label="Filtrar por tipo">
        {(['all', 'income', 'expense'] as const).map((k) => <button key={k} type="button" aria-pressed={kindFilter === k} className={kindFilter === k ? 'active' : ''} onClick={() => setKindFilter(k)}>{k === 'all' ? 'Todos' : k === 'income' ? 'Entradas' : 'Saídas'}</button>)}
      </div>
      </section>
      <ErrorNote message={searching ? found.error : undefined} />
      {searching && found.data && (
        <p className="small muted">
          {found.data.items.length === 0 ? 'Nada encontrado.' : `${visible.length} resultado(s) em todos os meses.`}
        </p>
      )}
      {!searching && txs.data && txs.data.items.length === 0 && (
        <div className="empty">
          <p>Nada lançado neste mês.</p>
          <p className="small muted">Toque no + para registrar uma entrada ou um gasto.</p>
        </div>
      )}
      {kindFilter !== 'all' && visible.length === 0 && (searching ? found.data : txs.data) && <p className="muted pad">Nenhum lançamento deste tipo.</p>}
      {groups.map(([day, items]) => (
        <div key={day} className="day-group">
          <h3 className="day-head">{dayLabel(day)}</h3>
          <ul className="list">
            {items.map((t) => (
              <li key={t.id}>
                <button type="button" className="row" aria-expanded={openId === t.id} onClick={() => setOpenId(openId === t.id ? null : t.id)}>
                  <span className={`avatar ${t.kind === 'income' ? 'in' : categoryColor(rootName(t.categoryId))}`} aria-hidden="true">
                    {(t.description || categoryName(t.categoryId) || (t.kind === 'income' ? 'E' : 'S')).trim().charAt(0).toUpperCase()}
                  </span>
                  <span className="grow">
                    <span>{t.description || categoryName(t.categoryId) || (t.kind === 'income' ? 'Entrada' : 'Saída')}</span>
                    <span className="small muted">
                      {categoryName(t.categoryId) ?? (t.kind === 'income' ? 'Entrada' : 'Sem categoria')}
                    </span>
                  </span>
                  <span className={t.kind === 'income' ? 'ok amount' : 'amount'}>
                    {t.kind === 'income' ? '+' : '−'} {formatBRL(t.amountCents)}
                  </span>
                </button>
                {openId === t.id && (
                  <EditTx
                    tx={t}
                    categories={categories}
                    onSaved={() => {
                      setOpenId(null);
                      onChanged();
                    }}
                    onDelete={() => remove(t.id)}
                  />
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {undoId && (
        <div className="undo-toast" role="status">
          <span>Lançamento apagado.</span>
          <button type="button" className="link" onClick={undo}>
            Desfazer
          </button>
        </div>
      )}
    </div>
  );
}
