import { useState } from 'react';
import { api, errorMessage, type AccountsData, type Category, type OpenInstallment, type OpenInstallments } from '../api';
import { CategorySelect, chosenAccountId, ErrorNote, Icon, MoneyInput } from '../components';
import { dayMonth, formatBRL, monthLabel, parseBRL, todayISO, daysFromToday, dueLabel } from '../format';
import { useLoad } from '../hooks';

export function Installments({ version, onChanged }: { version: number; onChanged: () => void }) {
  const list = useLoad(() => api.get<OpenInstallments>('/api/installments'), [version]);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [view, setView] = useState<'list' | 'calendar'>('list');
  const accounts = useLoad(() => api.get<AccountsData>('/api/accounts'), [version]);

  async function act(id: string, action: () => Promise<unknown>) {
    setBusyId(id);
    setError(undefined);
    try {
      await action();
      setOpenId(null);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const cats = useLoad(() => api.get<{ items: Category[] }>('/api/categories'), []);
  const data = list.data;
  const items = data?.items ?? [];
  const sumOf = (dir: 'payable' | 'receivable', onlyOverdue = false) =>
    items.filter((i) => i.direction === dir && (!onlyOverdue || i.overdue)).reduce((n, i) => n + i.amountCents, 0);
  const toPay = sumOf('payable');
  const toReceive = sumOf('receivable');
  const overduePay = sumOf('payable', true);
  const overdueReceive = sumOf('receivable', true);
  const overdue = items.filter((i) => i.overdue);
  const soon = items.filter((x) => !x.overdue && daysFromToday(x.dueOn) <= 7);
  const byMonth = new Map<string, OpenInstallment[]>();
  for (const i of items.filter((x) => !x.overdue && daysFromToday(x.dueOn) > 7)) {
    const m = i.dueOn.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), i]);
  }

  const row = (i: OpenInstallment) => {
    const incoming = i.direction === 'receivable';
    return (
      <li key={i.id}>
        <button type="button" className="row" onClick={() => setOpenId(openId === i.id ? null : i.id)}>
          <span className={incoming ? 'badge tone-in' : 'badge tone-out'}>
            <Icon name={incoming ? 'down' : 'up'} size={18} />
          </span>
          <span className="grow">
            <span>{i.name}</span>
            <span className={i.overdue ? 'small danger' : 'small muted'}>
              {i.totalCount > 1 ? `Parcela ${i.number} de ${i.totalCount} · ` : ''}
              {i.overdue ? 'venceu' : 'vence'} {dayMonth(i.dueOn)}
              {daysFromToday(i.dueOn) <= 7 && (
                <span className={`due-chip${i.overdue ? ' late' : daysFromToday(i.dueOn) <= 1 ? ' hot' : ''}`}>{dueLabel(daysFromToday(i.dueOn))}</span>
              )}
            </span>
          </span>
          <span className={incoming ? 'amount in' : 'amount'}>{formatBRL(i.amountCents)}</span>
        </button>
        {openId === i.id && (
          <div className="pad actions">
            <button
              type="button"
              className="btn primary"
              disabled={busyId === i.id}
              onClick={() => void act(i.id, () => api.post(`/api/installments/${i.id}/pay`, { paidOn: todayISO(), walletId: chosenAccountId(accounts.data?.items) || undefined }))}
            >
              {incoming ? 'Recebi' : 'Paguei'}
            </button>
            <button
              type="button"
              className="link tiny"
              disabled={busyId === i.id}
              onClick={() => void act(i.id, () => api.post(`/api/installments/${i.id}/cancel`, {}))}
            >
              Cancelar esta
            </button>
            <button type="button" className="link tiny" onClick={() => setEditId(editId === i.id ? null : i.id)}>
              {editId === i.id ? 'Fechar edição' : 'Editar'}
            </button>
            {i.totalCount > 1 && (
              <button
                type="button"
                className="link tiny"
                disabled={busyId === i.id}
                onClick={() => {
                  if (!window.confirm(`Cancelar todas as parcelas que faltam de "${i.name}"? As já pagas continuam.`)) return;
                  void act(i.id, () => api.patch(`/api/contracts/${i.contractId}`, { status: 'canceled' }));
                }}
              >
                Cancelar todas que faltam
              </button>
            )}
          </div>
        )}
        {openId === i.id && editId === i.id && (
          <EditInstallment
            item={i}
            categories={cats.data?.items ?? []}
            onDone={() => {
              setEditId(null);
              setOpenId(null);
              onChanged();
            }}
          />
        )}
      </li>
    );
  };

  return (
    <>
      <div className="between">
        <h2>Vencimentos</h2>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Fechar' : 'Lançar'}
        </button>
      </div>
      <ErrorNote message={list.error ?? error} />

      {adding && (
        <NewInstallments
          onSaved={() => {
            setAdding(false);
            onChanged();
          }}
        />
      )}

      {data && items.length > 0 && (
        <div className="flow two">
          <div className="flow-item">
            <span className="flow-icon tone-in">
              <Icon name="down" size={16} />
            </span>
            <span className="small muted">A receber</span>
            <strong>{formatBRL(toReceive)}</strong>
            {overdueReceive > 0 && <span className="small danger">{formatBRL(overdueReceive)} atrasado</span>}
          </div>
          <div className="flow-item">
            <span className="flow-icon tone-out">
              <Icon name="up" size={16} />
            </span>
            <span className="small muted">A pagar</span>
            <strong>{formatBRL(toPay)}</strong>
            {overduePay > 0 && <span className="small danger">{formatBRL(overduePay)} atrasado</span>}
          </div>
        </div>
      )}

      {data && items.length === 0 && !adding && (
        <div className="empty">
          <p>Nada previsto.</p>
          <p className="small muted">Toque em Lançar para registrar uma entrada ou saída que vai acontecer: parcelada ou todo mês.</p>
        </div>
      )}

      {items.length > 0 && (
        <div className="seg kind" role="group" aria-label="Forma de ver">
          <button type="button" className={view === 'list' ? 'on' : ''} onClick={() => setView('list')}>
            Lista
          </button>
          <button type="button" className={view === 'calendar' ? 'on' : ''} onClick={() => setView('calendar')}>
            Calendário
          </button>
        </div>
      )}
      {view === 'calendar' && items.length > 0 && <AgendaCalendar items={items} row={row} />}

      {view === 'list' && overdue.length > 0 && (
        <section className="venc-group">
          <div className="group-head danger">
            <h3>Atrasadas</h3>
            <span>{overdue.length}</span>
          </div>
          <ul className="list">{overdue.map(row)}</ul>
        </section>
      )}
      {view === 'list' && soon.length > 0 && (
        <section className="venc-group">
          <div className="group-head">
            <h3>Próximos 7 dias</h3>
            <span>{formatBRL(soon.filter((i) => i.direction === 'payable').reduce((n, i) => n + i.amountCents, 0))} a pagar</span>
          </div>
          <ul className="list">{soon.map(row)}</ul>
        </section>
      )}
      {view === 'list' && [...byMonth.entries()].map(([month, rows]) => (
        <section key={month} className="venc-group">
          <div className="group-head">
            <h3>{monthLabel(month)}</h3>
            <span>{formatBRL(rows.filter((i) => i.direction === 'payable').reduce((n, i) => n + i.amountCents, 0))} a pagar</span>
          </div>
          <ul className="list">{rows.map(row)}</ul>
        </section>
      ))}
    </>
  );
}

function addMonthsISO(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

type Repeat = 'once' | 'installments' | 'monthly';

function NewInstallments({ onSaved }: { onSaved: () => void }) {
  const [direction, setDirection] = useState<'receivable' | 'payable'>('payable');
  const [repeat, setRepeat] = useState<Repeat>('installments');
  const [name, setName] = useState('');
  const [each, setEach] = useState('');
  const [count, setCount] = useState(3);
  const [firstDue, setFirstDue] = useState(todayISO());
  const [categoryId, setCategoryId] = useState('');
  const cats = useLoad(() => api.get<{ items: Category[] }>('/api/categories'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const eachCents = parseBRL(each);
  const times = repeat === 'once' ? 1 : count;
  const valid = Number.isInteger(times) && times >= 1 && times <= 60;
  const incoming = direction === 'receivable';

  async function save() {
    if (!eachCents) return setError('Informe o valor.');
    if (!valid) return setError('Quantidade de 1 a 60.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/contracts', {
        name: name.trim(),
        direction,
        categoryId: categoryId || null,
        schedule: { mode: 'equal', totalCents: eachCents * times, count: times, firstDueOn: firstDue },
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  const summary = () => {
    if (!eachCents || !valid) return 'Escolha como se repete e preencha o valor.';
    const verb = incoming ? 'entra' : 'sai';
    if (repeat === 'once') return `${formatBRL(eachCents)} ${verb} em ${dayMonth(firstDue)}.`;
    const last = dayMonth(addMonthsISO(firstDue, times - 1));
    if (repeat === 'monthly') return `${formatBRL(eachCents)} ${verb} todo mês, ${times} meses, de ${dayMonth(firstDue)} até ${last}.`;
    return `${times} parcelas de ${formatBRL(eachCents)}, de ${dayMonth(firstDue)} até ${last}. Total ${formatBRL(eachCents * times)}.`;
  };

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="seg kind" role="group" aria-label="Tipo">
        <button type="button" className={incoming ? 'active income' : ''} onClick={() => { setDirection('receivable'); setCategoryId(''); }}>
          Vai entrar
        </button>
        <button type="button" className={!incoming ? 'active expense' : ''} onClick={() => { setDirection('payable'); setCategoryId(''); }}>
          Vai sair
        </button>
      </div>
      <label className="field">
        O que é
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
          placeholder={incoming ? 'Ex.: Mensalidade, salário, aluguel que recebo' : 'Ex.: Aluguel, maquininha, celular'}
        />
      </label>
      <label className="field">
        Categoria
        <CategorySelect categories={cats.data?.items ?? []} kind={incoming ? 'income' : 'expense'} value={categoryId} onChange={setCategoryId} />
      </label>
      <div className="seg" role="group" aria-label="Repetição">
        <button type="button" className={repeat === 'once' ? 'active' : ''} onClick={() => setRepeat('once')}>
          Uma vez
        </button>
        <button type="button" className={repeat === 'installments' ? 'active' : ''} onClick={() => setRepeat('installments')}>
          Parcelado
        </button>
        <button type="button" className={repeat === 'monthly' ? 'active' : ''} onClick={() => { setRepeat('monthly'); setCount(12); }}>
          Todo mês
        </button>
      </div>
      <div className="grid2">
        <label className="field">
          {repeat === 'once' ? 'Valor (R$)' : repeat === 'monthly' ? 'Valor por mês (R$)' : 'Valor de cada (R$)'}
          <MoneyInput value={each} onChange={setEach} placeholder="0,00" required />
        </label>
        {repeat !== 'once' && (
          <label className="field">
            {repeat === 'monthly' ? 'Por quantos meses' : 'Quantas vezes'}
            <input type="number" min={2} max={60} value={count} onChange={(e) => setCount(Number(e.target.value))} />
          </label>
        )}
      </div>
      <label className="field">
        {repeat === 'once' ? 'Data' : 'Primeiro vencimento'}
        <input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} required />
      </label>
      <p className="small muted">{summary()}</p>
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Lançar'}
      </button>
    </form>
  );
}

function EditInstallment({ item, categories, onDone }: { item: OpenInstallment; categories: Category[]; onDone: () => void }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState((item.amountCents / 100).toFixed(2).replace('.', ','));
  const [dueOn, setDueOn] = useState(item.dueOn);
  const [categoryId, setCategoryId] = useState(item.categoryId ?? '');
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const incoming = item.direction === 'receivable';

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseBRL(amount);
    if (cents === null || cents <= 0) return setError('Confira o valor.');
    setBusy(true);
    setError(undefined);
    try {
      if (cents !== item.amountCents || dueOn !== item.dueOn) {
        await api.patch(`/api/installments/${item.id}`, { amountCents: cents, dueOn, applyToFollowing: following && cents !== item.amountCents });
      }
      if (name.trim() !== item.name || categoryId !== (item.categoryId ?? '')) {
        await api.patch(`/api/contracts/${item.contractId}`, { name: name.trim(), categoryId: categoryId || null });
      }
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form className="pad stack" onSubmit={save}>
      <ErrorNote message={error} />
      <label className="field">
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} required />
      </label>
      <label className="field">
        Valor desta parcela
        <MoneyInput value={amount} onChange={setAmount} required />
      </label>
      {item.totalCount > 1 && item.number < item.totalCount && (
        <label className="row">
          <input type="checkbox" checked={following} onChange={(e) => setFollowing(e.target.checked)} />
          <span className="grow small">Usar esse valor também nas próximas parcelas</span>
        </label>
      )}
      <label className="field">
        Vencimento
        <input type="date" value={dueOn} onChange={(e) => setDueOn(e.target.value)} required />
      </label>
      <label className="field">
        Categoria
        <CategorySelect categories={categories} kind={incoming ? 'income' : 'expense'} value={categoryId} onChange={setCategoryId} />
      </label>
      <button type="submit" className="btn primary wide" disabled={busy}>
        Salvar
      </button>
    </form>
  );
}

const WEEK = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];

/** Mês em grade: pontos verdes (entra) e vermelhos (sai) nos dias com vencimento; tocar no dia lista o que vence nele. */
function AgendaCalendar({ items, row }: { items: OpenInstallment[]; row: (i: OpenInstallment) => React.ReactNode }) {
  const today = todayISO();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(null);
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = first.getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    setPicked(null);
  };
  const on = (iso: string) => items.filter((i) => i.dueOn === iso);
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length: days }, (_, k) => k + 1)];
  const dayItems = picked ? on(picked) : [];
  return (
    <section className="stack">
      <div className="between">
        <button type="button" className="btn" aria-label="Mês anterior" onClick={() => shift(-1)}>
          ‹
        </button>
        <strong>{monthLabel(month)}</strong>
        <button type="button" className="btn" aria-label="Próximo mês" onClick={() => shift(1)}>
          ›
        </button>
      </div>
      <div className="cal" role="grid">
        {WEEK.map((w, i) => (
          <span key={i} className="cal-head small muted">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <span key={`e${i}`} />;
          const iso = `${month}-${String(d).padStart(2, '0')}`;
          const list = on(iso);
          const hasIn = list.some((x) => x.direction === 'receivable');
          const hasOut = list.some((x) => x.direction === 'payable');
          return (
            <button
              key={iso}
              type="button"
              className={`cal-day${iso === today ? ' today' : ''}${iso === picked ? ' picked' : ''}`}
              disabled={list.length === 0}
              onClick={() => setPicked(iso === picked ? null : iso)}
              aria-label={`Dia ${d}${list.length ? `, ${list.length} vencimento(s)` : ''}`}
            >
              <span>{d}</span>
              <span className="cal-dots">
                {hasIn && <i className="in" />}
                {hasOut && <i className="out" />}
              </span>
            </button>
          );
        })}
      </div>
      {picked && (
        <>
          <h3>{dayMonth(picked)}</h3>
          <ul className="list">{dayItems.map(row)}</ul>
        </>
      )}
      {!picked && <p className="small muted">Toque em um dia marcado para ver o que vence nele.</p>}
    </section>
  );
}
