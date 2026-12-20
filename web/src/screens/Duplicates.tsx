import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';
import { dayMonth, formatBRL } from '../format';
import { useLoad } from '../hooks';

interface Dup {
  dropId: string;
  date: string;
  kind: 'income' | 'expense';
  amountCents: number;
  manualDescription: string;
  statementDescription: string;
}

/** Lançamentos que foram digitados ou colados do Notas e que o extrato já trouxe: some o manual e fica o do banco. */
export function Duplicates({ onChanged }: { onChanged: () => void }) {
  const list = useLoad(() => api.get<{ items: Dup[] }>('/api/duplicates'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState<number>();
  const items = list.data?.items ?? [];

  async function merge(ids: string[]) {
    setBusy(true);
    setError(undefined);
    try {
      const res = await api.post<{ removed: number }>('/api/duplicates/merge', { ids });
      setDone(res.removed);
      list.reload();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Lançamentos repetidos</h2>
      <p className="muted">
        Aqui aparece o que você anotou à mão (ou colou do Notas) e que o extrato do banco também trouxe, com a mesma conta, data e valor. Ao limpar, fica o lançamento do extrato e some o digitado.
      </p>
      <ErrorNote message={error ?? list.error} />
      {done !== undefined && (
        <p className="note" role="status">
          {done} repetido(s) removido(s).
        </p>
      )}
      {list.data && items.length === 0 && <p className="muted">Nenhum repetido encontrado.</p>}
      {items.length > 0 && (
        <>
          <ul className="list">
            {items.map((d) => (
              <li key={d.dropId} className="row">
                <span className="grow">
                  <span>
                    {dayMonth(d.date)} · {d.manualDescription || 'sem descrição'}
                  </span>
                  <span className="small muted">No extrato: {d.statementDescription || 'sem descrição'}</span>
                </span>
                <strong className={d.kind === 'expense' ? '' : 'pos'}>
                  {d.kind === 'expense' ? '−' : '+'}
                  {formatBRL(d.amountCents)}
                </strong>
                <button type="button" className="link danger" disabled={busy} onClick={() => void merge([d.dropId])}>
                  Remover
                </button>
              </li>
            ))}
          </ul>
          <button
            type="button"
            className="btn primary wide"
            disabled={busy}
            onClick={() => window.confirm(`Remover os ${items.length} lançamentos digitados e ficar com os do extrato?`) && void merge(items.map((d) => d.dropId))}
          >
            Remover todos os {items.length} repetidos
          </button>
        </>
      )}
    </>
  );
}
