import { useState } from 'react';
import { api, errorMessage, type BalanceData } from '../api';
import { ErrorNote, MoneyInput } from '../components';
import { formatBRL, parseBRL } from '../format';
import { useLoad } from '../hooks';

/** Saldo na conta, com "Acertar saldo" para igualar ao que o banco mostra. */
export function BalanceCard({ version }: { version: number }) {
  const bal = useLoad(() => api.get<BalanceData>('/api/balance'), [version]);
  const [editBal, setEditBal] = useState(false);
  const [balInput, setBalInput] = useState('');
  const [balNeg, setBalNeg] = useState(false);
  const [balBusy, setBalBusy] = useState(false);
  const [balError, setBalError] = useState<string>();
  async function saveBalance() {
    const cents = parseBRL(balInput);
    if (cents === null) return setBalError('Informe o saldo que aparece no app do seu banco.');
    setBalBusy(true);
    setBalError(undefined);
    try {
      await api.post('/api/balance', { balanceCents: balNeg ? -cents : cents });
      setEditBal(false);
      bal.reload();
    } catch (err) {
      setBalError(errorMessage(err));
    } finally {
      setBalBusy(false);
    }
  }

  return (
    <section className="card stack-tight">
        <div className="between">
          <span className="small muted">Saldo na conta</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              setEditBal((v) => !v);
              setBalInput('');
              setBalNeg(false);
              setBalError(undefined);
            }}
          >
            {editBal ? 'Cancelar' : 'Acertar saldo'}
          </button>
        </div>
        <strong className={`big${bal.data && bal.data.balanceCents < 0 ? ' danger' : ''}`}>{bal.data ? formatBRL(bal.data.balanceCents) : '…'}</strong>
        {!editBal && <span className="small muted">Soma o que você lançou ou importou. Se não bater com o banco, toque em “Acertar saldo”.</span>}
        {editBal && (
          <form
            className="stack-tight"
            onSubmit={(e) => {
              e.preventDefault();
              void saveBalance();
            }}
          >
            <label className="field">
              Saldo que aparece no seu banco hoje
              <MoneyInput value={balInput} onChange={setBalInput} autoFocus />
            </label>
            <label className="row static">
              <input type="checkbox" checked={balNeg} onChange={(e) => setBalNeg(e.target.checked)} />
              <span>Está negativo</span>
            </label>
            <ErrorNote message={balError ?? bal.error} />
            <button type="submit" className="btn primary wide" disabled={balBusy}>
              Salvar saldo
            </button>
          </form>
        )}
    </section>
  );
}
