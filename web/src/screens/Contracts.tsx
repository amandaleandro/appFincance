import { useState } from 'react';
import {
  api,
  errorMessage,
  type ContractDetail,
  type ContractList,
  type ContractSummary,
  type InstallmentStatus,
} from '../api';
import { barClass, ErrorNote, Icon } from '../components';
import { dayMonth, formatBRL, monthLabel, parseBRL, todayISO } from '../format';
import { useLoad } from '../hooks';

const LABEL: Record<InstallmentStatus, string> = {
  pending: 'A vencer',
  overdue: 'Atrasada',
  paid: 'Paga',
  canceled: 'Cancelada',
};

export function Contracts({ version, onChanged }: { version: number; onChanged: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useLoad(() => api.get<ContractList>('/api/contracts'), [version]);

  if (openId) {
    return (
      <ContractView
        id={openId}
        version={version}
        onBack={() => setOpenId(null)}
        onChanged={onChanged}
      />
    );
  }

  const data = list.data;
  return (
    <>
      <div className="between">
        <h2>Contratos</h2>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Fechar' : 'Novo contrato'}
        </button>
      </div>
      <ErrorNote message={list.error} />

      {adding && (
        <NewContract
          onSaved={(id) => {
            setAdding(false);
            onChanged();
            setOpenId(id);
          }}
        />
      )}

      {data && data.items.length === 0 && !adding && (
        <p className="muted">Nenhum contrato. Cadastre o primeiro (uma atlética, por exemplo) e defina as parcelas.</p>
      )}

      {data && data.items.length > 0 && <Projection data={data} />}

      <ul className="list">
        {data?.items.map((c) => (
          <li key={c.id} className={c.status === 'active' ? '' : 'inactive'}>
            <button type="button" className="row" onClick={() => setOpenId(c.id)}>
              <span className={c.direction === 'receivable' ? 'badge tone-in' : 'badge tone-out'}>
                <Icon name={c.direction === 'receivable' ? 'down' : 'up'} size={18} />
              </span>
              <span className="grow">
                <span>{c.name}</span>
                <span className="small muted">
                  {c.direction === 'receivable' ? 'A receber' : 'A pagar'}
                  {c.counterparty ? ` · ${c.counterparty}` : ''}
                  {c.status === 'closed' ? ' · encerrado' : ''}
                  {c.status === 'canceled' ? ' · cancelado' : ''}
                </span>
                <span className="small muted">
                  {c.paidCount} de {c.totalCount} pagas
                  {c.nextDueOn ? ` · próxima ${dayMonth(c.nextDueOn)}` : ''}
                  {c.overdueCount > 0 ? ` · ${c.overdueCount} atrasada(s)` : ''}
                </span>
              </span>
              <span className="amount">{formatBRL(c.pendingCents)}</span>
            </button>
            <div className="pad">
              <div className={`progress ${barClass(c.paidCents, c.totalCents)}`} role="presentation">
                <span />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Projection({ data }: { data: ContractList }) {
  const late = data.overdue.inCents + data.overdue.outCents > 0;
  return (
    <div className="card">
      <strong>Próximos meses</strong>
      <div className="small muted">Parcelas que ainda faltam pagar ou receber</div>
      {late && (
        <p className="note danger">
          Atrasado: {formatBRL(data.overdue.inCents)} a receber e {formatBRL(data.overdue.outCents)} a pagar.
        </p>
      )}
      <table className="projection">
        <thead>
          <tr>
            <th>Mês</th>
            <th>Entra</th>
            <th>Sai</th>
          </tr>
        </thead>
        <tbody>
          {data.projection.map((p) => (
            <tr key={p.month}>
              <td>{monthLabel(p.month)}</td>
              <td className="in">{formatBRL(p.inCents)}</td>
              <td>{formatBRL(p.outCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ContractView({
  id,
  version,
  onBack,
  onChanged,
}: {
  id: string;
  version: number;
  onBack: () => void;
  onChanged: () => void;
}) {
  const detail = useLoad(() => api.get<ContractDetail>(`/api/contracts/${id}`), [id, version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string>();

  async function act(key: string, action: () => Promise<unknown>) {
    setBusyId(key);
    setError(undefined);
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const d = detail.data;
  const receivable = d?.contract.direction === 'receivable';
  const active = d?.contract.status === 'active';

  return (
    <>
      <button type="button" className="link" onClick={onBack}>
        ‹ Contratos
      </button>
      <ErrorNote message={detail.error ?? error} />
      {d && (
        <>
          <h2>{d.contract.name}</h2>
          <p className="muted small">
            {receivable ? 'A receber' : 'A pagar'}
            {d.contract.counterparty ? ` · ${d.contract.counterparty}` : ''}
            {d.contract.status === 'closed' ? ' · encerrado' : ''}
            {d.contract.status === 'canceled' ? ' · cancelado' : ''}
          </p>
          {d.contract.notes && <p>{d.contract.notes}</p>}

          <ul className="list">
            {d.installments.map((i) => (
              <li key={i.id}>
                <div className="row static">
                  <span className="date">{dayMonth(i.dueOn)}</span>
                  <span className="grow">
                    <span>Parcela {i.number}</span>
                    <span className={`chip ${i.status}`}>{LABEL[i.status]}</span>
                  </span>
                  <span className="amount">{formatBRL(i.amountCents)}</span>
                </div>
                {(i.status === 'pending' || i.status === 'overdue') && (
                  <div className="pad actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busyId === i.id}
                      onClick={() => act(i.id, () => api.post(`/api/installments/${i.id}/pay`, { paidOn: todayISO() }))}
                    >
                      {receivable ? 'Recebi' : 'Paguei'}
                    </button>
                    <button
                      type="button"
                      className="link"
                      disabled={busyId === i.id}
                      onClick={() => act(i.id, () => api.post(`/api/installments/${i.id}/cancel`, {}))}
                    >
                      Cancelar parcela
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>

          {active && (
            <button
              type="button"
              className="link"
              disabled={busyId === 'contract'}
              onClick={() => {
                if (!window.confirm('Cancelar o contrato? As parcelas pendentes serão canceladas; as pagas ficam.')) return;
                void act('contract', () => api.patch(`/api/contracts/${id}`, { status: 'canceled' }));
              }}
            >
              Cancelar contrato
            </button>
          )}
        </>
      )}
    </>
  );
}

interface CustomRow {
  dueOn: string;
  amount: string;
}

function NewContract({ onSaved }: { onSaved: (id: string) => void }) {
  const [name, setName] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [direction, setDirection] = useState<'receivable' | 'payable'>('receivable');
  const [mode, setMode] = useState<'equal' | 'custom'>('equal');
  const [total, setTotal] = useState('');
  const [count, setCount] = useState(3);
  const [firstDue, setFirstDue] = useState(todayISO());
  const [rows, setRows] = useState<CustomRow[]>([{ dueOn: todayISO(), amount: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const setRow = (idx: number, patch: Partial<CustomRow>) =>
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));

  async function save() {
    let schedule: unknown;
    if (mode === 'equal') {
      const totalCents = parseBRL(total);
      if (!totalCents) return setError('Informe o valor total.');
      schedule = { mode: 'equal', totalCents, count, firstDueOn: firstDue };
    } else {
      const items = rows.map((r) => ({ dueOn: r.dueOn, amountCents: parseBRL(r.amount) }));
      if (items.some((i) => !i.amountCents || !i.dueOn)) return setError('Preencha data e valor de todas as parcelas.');
      schedule = { mode: 'custom', items };
    }
    setBusy(true);
    setError(undefined);
    try {
      const { id } = await api.post<{ id: string }>('/api/contracts', {
        name: name.trim(),
        counterparty: counterparty.trim() || null,
        direction,
        schedule,
      });
      onSaved(id);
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
        Nome do contrato
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Treinos da Atlética" />
      </label>
      <label className="field">
        Com quem (opcional)
        <input value={counterparty} onChange={(e) => setCounterparty(e.target.value)} maxLength={120} />
      </label>

      <div className="seg" role="group" aria-label="Tipo">
        <button type="button" className={`btn ${direction === 'receivable' ? 'on' : ''}`} onClick={() => setDirection('receivable')}>
          A receber
        </button>
        <button type="button" className={`btn ${direction === 'payable' ? 'on' : ''}`} onClick={() => setDirection('payable')}>
          A pagar
        </button>
      </div>

      <div className="seg" role="group" aria-label="Parcelas">
        <button type="button" className={`btn ${mode === 'equal' ? 'on' : ''}`} onClick={() => setMode('equal')}>
          Parcelas iguais
        </button>
        <button type="button" className={`btn ${mode === 'custom' ? 'on' : ''}`} onClick={() => setMode('custom')}>
          Uma a uma
        </button>
      </div>

      {mode === 'equal' ? (
        <>
          <div className="grid2">
            <label className="field">
              Valor total (R$)
              <input value={total} onChange={(e) => setTotal(e.target.value)} inputMode="decimal" placeholder="0,00" required />
            </label>
            <label className="field">
              Parcelas
              <input
                type="number"
                min={1}
                max={60}
                value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(60, Number(e.target.value) || 1)))}
              />
            </label>
          </div>
          <label className="field">
            Primeiro vencimento
            <input type="date" value={firstDue} onChange={(e) => setFirstDue(e.target.value)} required />
          </label>
        </>
      ) : (
        <>
          {rows.map((r, idx) => (
            <div className="grid2" key={idx}>
              <label className="field">
                Vencimento
                <input type="date" value={r.dueOn} onChange={(e) => setRow(idx, { dueOn: e.target.value })} required />
              </label>
              <label className="field">
                Valor (R$)
                <input value={r.amount} onChange={(e) => setRow(idx, { amount: e.target.value })} inputMode="decimal" placeholder="0,00" required />
              </label>
            </div>
          ))}
          <div className="between">
            <button
              type="button"
              className="link"
              disabled={rows.length >= 60}
              onClick={() => setRows((rs) => [...rs, { dueOn: rs[rs.length - 1]?.dueOn ?? todayISO(), amount: '' }])}
            >
              + Parcela
            </button>
            {rows.length > 1 && (
              <button type="button" className="link" onClick={() => setRows((rs) => rs.slice(0, -1))}>
                Remover última
              </button>
            )}
          </div>
        </>
      )}

      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Criar contrato'}
      </button>
    </form>
  );
}
