import { useState } from 'react';
import { api, errorMessage, type AccountsData } from '../api';
import { ErrorNote, MoneyInput } from '../components';
import { formatBRL, parseBRL } from '../format';
import { useCountUp, useLoad } from '../hooks';

/** Saldo total e de cada conta, com "Acertar saldo" para igualar ao que o banco mostra. */
export function BalanceCard({ version }: { version: number }) {
  const acc = useLoad(() => api.get<AccountsData>('/api/accounts'), [version]);
  const [editId, setEditId] = useState<string>();
  const [input, setInput] = useState('');
  const [neg, setNeg] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const all = acc.data?.items ?? [];
  const items = all.filter((a) => !a.card && !a.benefit);
  const cards = all.filter((a) => a.card);
  const benefits = all.filter((a) => a.benefit);
  const many = items.length > 1;

  async function save(id: string) {
    const cents = parseBRL(input);
    if (cents === null) return setError('Informe o saldo que aparece no app do seu banco.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post(`/api/accounts/${id}/balance`, { balanceCents: neg ? -cents : cents });
      setEditId(undefined);
      acc.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const form = (id: string) => (
    <form
      className="stack-tight"
      onSubmit={(e) => {
        e.preventDefault();
        void save(id);
      }}
    >
      <label className="field">
        Saldo que aparece no seu banco hoje
        <MoneyInput value={input} onChange={setInput} autoFocus />
      </label>
      <label className="row static">
        <input type="checkbox" checked={neg} onChange={(e) => setNeg(e.target.checked)} />
        <span>Está negativo</span>
      </label>
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        Salvar saldo
      </button>
    </form>
  );
  const toggle = (id: string) => {
    setEditId((cur) => (cur === id ? undefined : id));
    setInput('');
    setNeg(false);
    setError(undefined);
  };

  const [detail, setDetail] = useState(false);
  const total = acc.data?.totalCents;
  const shownTotal = useCountUp(total);
  return (
    <section className="balance-hero stack-tight">
      <div className="between">
        <span className="small muted">{many ? 'Dinheiro que você tem agora (todas as contas)' : 'Dinheiro na conta agora'}</span>
        {!many && items[0] && (
          <button type="button" className="link" onClick={() => toggle(items[0]!.id)}>
            {editId ? 'Cancelar' : 'Acertar saldo'}
          </button>
        )}

      </div>
      <strong className={`balance-value${total !== undefined && total < 0 ? ' danger' : ''}`}>{shownTotal !== undefined ? formatBRL(shownTotal) : '…'}</strong>
      <ErrorNote message={acc.error} />
      {!many && editId && form(editId)}
      {(many || cards.length > 0 || benefits.length > 0) && (
        <button type="button" className="link hero-more" aria-expanded={detail} onClick={() => setDetail(!detail)}>
          {detail ? 'Esconder contas' : 'Ver por conta'}
        </button>
      )}
      {many && detail && (
        <ul className="plain stack-tight">
          {items.map((a) => (
            <li key={a.id}>
              <div className="between">
                <span>{a.name}</span>
                <span>
                  <strong className={a.balanceCents < 0 ? 'danger' : ''}>{formatBRL(a.balanceCents)}</strong>{' '}
                  <button type="button" className="link" onClick={() => toggle(a.id)}>
                    {editId === a.id ? 'Cancelar' : 'Acertar'}
                  </button>
                </span>
              </div>
              {editId === a.id && form(a.id)}
            </li>
          ))}
        </ul>
      )}
      {detail && benefits.length > 0 && (
        <ul className="plain stack-tight">
          {benefits.map((b) => (
            <li key={b.id} className="between">
              <span>
                {b.name}
                <span className="small muted"> · gastou {formatBRL(b.benefit!.spentCents)} no mês</span>
              </span>
              <strong className={b.balanceCents < 0 ? 'danger' : ''}>{formatBRL(b.balanceCents)}</strong>
            </li>
          ))}
        </ul>
      )}
      {detail && cards.length > 0 && (
        <ul className="plain stack-tight">
          {cards.map((c) => (
            <li key={c.id} className="between">
              <span>
                {c.name}
                <span className="small muted"> · fatura aberta {formatBRL(c.card!.openCents)}</span>
              </span>
              <strong className={c.card!.owedCents > 0 ? 'danger' : ''}>deve {formatBRL(c.card!.owedCents)}</strong>
            </li>
          ))}
        </ul>
      )}
      {detail && (many || cards.length > 0 || benefits.length > 0) && <span className="small muted">Criar contas, cartões e transferir: Mais › Contas.</span>}
    </section>
  );
}
