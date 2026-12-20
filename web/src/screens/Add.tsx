import { useState } from 'react';
import { api, errorMessage, type Category, type Wallet } from '../api';
import { AccountPicker, CategorySelect, chosenAccountId, ErrorNote, MoneyInput } from '../components';
import { parseBRL, todayISO } from '../format';

interface Props {
  wallets: Wallet[];
  categories: Category[];
  onClose: () => void;
  onSaved: () => void;
  /** Vindo de um atalho do iPhone: ?novo=gasto&valor=25,90&desc=Padaria */
  initial?: { kind: 'income' | 'expense'; amount: string; description: string };
}

export function AddSheet({ wallets, categories, onClose, onSaved, initial }: Props) {
  const [kind, setKind] = useState<'income' | 'expense'>(initial?.kind ?? 'expense');
  const [amount, setAmount] = useState(initial?.amount ?? '');
  const [walletId, setWalletId] = useState(() => chosenAccountId(wallets));
  const [categoryId, setCategoryId] = useState('');
  const [description, setDescription] = useState(initial?.description ?? '');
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

        <AccountPicker accounts={wallets} value={walletId} onChange={setWalletId} />
        <label className="field">
          Valor (R$)
          <MoneyInput
            className="amount-input"
            value={amount}
            onChange={setAmount}
           
            placeholder="0,00"
            autoFocus
            required
          />
        </label>

        <label className="field">
          Descrição
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
        </label>

        <label className="field">
          Categoria
          <CategorySelect categories={categories} kind={kind} value={categoryId} onChange={setCategoryId} />
        </label>

        <details className="more-details">
          <summary>Mais detalhes (data)</summary>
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
