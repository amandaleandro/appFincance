import { useState } from 'react';
import { api, errorMessage, type OpenInstallment, type OpenInstallments } from '../api';
import { ErrorNote, Icon } from '../components';
import { dayMonth, formatBRL, monthLabel, parseBRL, todayISO } from '../format';
import { useLoad } from '../hooks';

export function Installments({ version, onChanged }: { version: number; onChanged: () => void }) {
  const list = useLoad(() => api.get<OpenInstallments>('/api/installments'), [version]);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string>();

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

  const data = list.data;
  const items = (data?.items ?? []).filter((i) => i.direction === 'payable');
  const totalCents = items.reduce((n, i) => n + i.amountCents, 0);
  const overdueCents = items.filter((i) => i.overdue).reduce((n, i) => n + i.amountCents, 0);
  const overdue = items.filter((i) => i.overdue);
  const byMonth = new Map<string, OpenInstallment[]>();
  for (const i of items.filter((x) => !x.overdue)) {
    const m = i.dueOn.slice(0, 7);
    byMonth.set(m, [...(byMonth.get(m) ?? []), i]);
  }

  const row = (i: OpenInstallment) => {
    return (
      <li key={i.id}>
        <button type="button" className="row" onClick={() => setOpenId(openId === i.id ? null : i.id)}>
          <span className="badge tone-out">
            <Icon name="up" size={18} />
          </span>
          <span className="grow">
            <span>{i.name}</span>
            <span className={i.overdue ? 'small danger' : 'small muted'}>
              {i.totalCount > 1 ? `Parcela ${i.number} de ${i.totalCount} · ` : ''}
              {i.overdue ? 'venceu' : 'vence'} {dayMonth(i.dueOn)}
            </span>
          </span>
          <span className="amount">{formatBRL(i.amountCents)}</span>
        </button>
        {openId === i.id && (
          <div className="pad actions">
            <button
              type="button"
              className="btn primary"
              disabled={busyId === i.id}
              onClick={() => void act(i.id, () => api.post(`/api/installments/${i.id}/pay`, { paidOn: todayISO() }))}
            >
              Paguei
            </button>
            <button
              type="button"
              className="link tiny"
              disabled={busyId === i.id}
              onClick={() => void act(i.id, () => api.post(`/api/installments/${i.id}/cancel`, {}))}
            >
              Cancelar esta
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
      </li>
    );
  };

  return (
    <>
      <div className="between">
        <h2>Contas a pagar</h2>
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
            <span className="flow-icon tone-out">
              <Icon name="up" size={16} />
            </span>
            <span className="small muted">Falta pagar</span>
            <strong>{formatBRL(totalCents)}</strong>
          </div>
          <div className="flow-item">
            <span className="flow-icon tone-out">
              <Icon name="alert" size={16} />
            </span>
            <span className="small muted">Atrasado</span>
            <strong className={overdueCents > 0 ? 'danger' : ''}>{formatBRL(overdueCents)}</strong>
          </div>
        </div>
      )}

      {data && items.length === 0 && !adding && (
        <div className="empty">
          <p>Nenhuma conta a pagar.</p>
          <p className="small muted">Toque em Lançar para registrar aluguel, maquininha ou qualquer parcela.</p>
        </div>
      )}

      {overdue.length > 0 && (
        <>
          <h3 className="danger">Atrasadas</h3>
          <ul className="list">{overdue.map(row)}</ul>
        </>
      )}
      {[...byMonth.entries()].map(([month, rows]) => (
        <section key={month}>
          <h3>{monthLabel(month)}</h3>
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

function NewInstallments({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [each, setEach] = useState('');
  const [count, setCount] = useState(1);
  const [firstDue, setFirstDue] = useState(todayISO());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const eachCents = parseBRL(each);
  const valid = count >= 1 && count <= 60 && Number.isInteger(count);

  async function save() {
    if (!eachCents) return setError('Informe o valor de cada parcela.');
    if (!valid) return setError('Quantas parcelas: de 1 a 60.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/contracts', {
        name: name.trim(),
        direction: 'payable',
        schedule: { mode: 'equal', totalCents: eachCents * count, count, firstDueOn: firstDue },
      });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="field">
        O que é
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Ex.: Aluguel, maquininha, celular" />
      </label>
      <div className="grid2">
        <label className="field">
          Valor de cada (R$)
          <input value={each} onChange={(e) => setEach(e.target.value)} inputMode="decimal" placeholder="0,00" required />
        </label>
        <label className="field">
          Quantas vezes
          <input type="number" min={1} max={60} value={count} onChange={(e) => setCount(Number(e.target.value))} />
        </label>
      </div>
      <label className="field">
        Primeiro vencimento
        <input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} required />
      </label>
      {eachCents && valid ? (
        <p className="small muted">
          {count === 1
            ? `1 parcela de ${formatBRL(eachCents)} em ${dayMonth(firstDue)}.`
            : `${count} parcelas de ${formatBRL(eachCents)}, todo mês, de ${dayMonth(firstDue)} até ${dayMonth(addMonthsISO(firstDue, count - 1))}. Total ${formatBRL(eachCents * count)}.`}
        </p>
      ) : (
        <p className="small muted">1 vez é uma conta avulsa. Para algo mensal, ponha por quantos meses.</p>
      )}
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Lançar parcelas'}
      </button>
    </form>
  );
}
