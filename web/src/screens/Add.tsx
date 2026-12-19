import { useState } from 'react';
import { api, errorMessage, type Category, type Wallet } from '../api';
import { ErrorNote } from '../components';
import { parseBRL, todayISO } from '../format';

interface Props {
  wallets: Wallet[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
}

// Só guarda a última carteira usada (preferência sem dado sensível).
const LAST_WALLET = 'lastWallet';
const readLastWallet = () => {
  try {
    return localStorage.getItem(LAST_WALLET);
  } catch {
    return null;
  }
};

export function AddSheet({ wallets, categories, onClose, onSaved }: Props) {
  const [kind, setKind] = useState<'income' | 'expense'>('expense');
  const [amount, setAmount] = useState('');
  const [walletId, setWalletId] = useState(() => {
    const last = readLastWallet();
    return wallets.find((w) => w.id === last)?.id ?? wallets.find((w) => w.kind === 'personal')?.id ?? '';
  });
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState('');
  const [date, setDate] = useState(todayISO());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const options = categories.filter((c) => c.kind === kind);

  async function save() {
    const amountCents = parseBRL(amount);
    if (!amountCents) return setError('Informe um valor maior que zero.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/transactions', {
        walletId,
        categoryId: categoryId || null,
        kind,
        amountCents,
        occurredOn: date,
        description: description.trim(),
      });
      try {
        localStorage.setItem(LAST_WALLET, walletId);
      } catch {
        /* armazenamento indisponível: sem problema */
      }
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="backdrop" onClick={onClose}>
      <form
        className="sheet"
        role="dialog"
        aria-label="Novo lançamento"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="seg kind" role="group" aria-label="Tipo">
          <button type="button" className={kind === 'income' ? 'active income' : ''} onClick={() => { setKind('income'); setCategoryId(''); }}>
            Entrou
          </button>
          <button type="button" className={kind === 'expense' ? 'active expense' : ''} onClick={() => { setKind('expense'); setCategoryId(''); }}>
            Saiu
          </button>
        </div>

        <label className="field">
          Valor (R$)
          <input
            className="amount-input"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="0,00"
            autoFocus
            required
          />
        </label>

        <label className="field">
          Descrição
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
        </label>

        <details className="more-details">
          <summary>Mais detalhes (categoria, carteira, data)</summary>
        <div className="seg" role="group" aria-label="Carteira">
          {wallets.map((w) => (
            <button key={w.id} type="button" className={w.id === walletId ? 'active' : ''} onClick={() => setWalletId(w.id)}>
              {w.name}
            </button>
          ))}
        </div>

        <label className="field">
          Categoria
          <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
            <option value="">Sem categoria</option>
            {options.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          Data
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </label>

        </details>

        <ErrorNote message={error} />
        <button type="submit" className="btn primary wide" disabled={busy}>
          {busy ? 'Salvando…' : 'Salvar'}
        </button>
        <button type="button" className="link" onClick={onClose}>
          Cancelar
        </button>
      </form>
    </div>
  );
}
