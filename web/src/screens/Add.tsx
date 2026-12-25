import { useState } from 'react';
import { api, errorMessage, type Category, type Wallet } from '../api';
import { AccountPicker, chosenAccountId, ErrorNote, MoneyInput } from '../components';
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

  const mine = categories.filter((c) => c.kind === kind);
  const tops = mine.filter((c) => c.parentId === null);
  const rootId = mine.find((c) => c.id === categoryId)?.parentId ?? categoryId;
  const subs = rootId ? mine.filter((c) => c.parentId === rootId) : [];
  const [when, setWhen] = useState<'today' | 'yesterday' | 'other'>('today');
  function pickWhen(w: 'today' | 'yesterday' | 'other') {
    setWhen(w);
    if (w === 'today') setDate(todayISO());
    if (w === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      setDate(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    }
  }

  async function save() {
    const amountCents = parseBRL(amount);
    if (busy) return;
    if (!amountCents || amountCents <= 0) return setError('Informe um valor maior que zero.');
    if (!walletId) return setError('Selecione uma conta.');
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
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="backdrop" onClick={busy ? undefined : onClose}>
      <form
        className="sheet transaction-sheet"
        role="dialog"
        aria-label="Novo lançamento"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="sheet-grip" aria-hidden="true" />
        <div className="between"><h2>Novo lançamento</h2><button type="button" className="link" onClick={onClose} disabled={busy}>Fechar</button></div>
        <p className="small muted">Registre uma receita ou despesa.</p>
        <div className="seg kind" role="group" aria-label="Tipo">
          <button type="button" aria-pressed={kind === 'income'} className={kind === 'income' ? 'active income' : ''} onClick={() => { setKind('income'); setCategoryId(''); }}>
            Receita
          </button>
          <button type="button" aria-pressed={kind === 'expense'} className={kind === 'expense' ? 'active expense' : ''} onClick={() => { setKind('expense'); setCategoryId(''); }}>
            Despesa
          </button>
        </div>

        <label className="amount-field">
          <span className="small muted">Valor</span>
          <span className="amount-line">
            <span className="amount-cur">R$</span>
            <MoneyInput className="amount-input" value={amount} onChange={setAmount} placeholder="0,00" autoFocus required />
          </span>
        </label>

        <label className="field">
          Descrição
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder={kind === 'income' ? 'Ex.: Aula da Marina' : 'Ex.: Mercado, padaria'} />
        </label>

        <div className="field">
          Categoria
          <div className="chips" role="group" aria-label="Categoria">
            <button type="button" className={`chip${categoryId === '' ? ' on' : ''}`} onClick={() => setCategoryId('')}>
              Nenhuma
            </button>
            {tops.map((t) => (
              <button key={t.id} type="button" className={`chip${rootId === t.id ? ' on' : ''}`} onClick={() => setCategoryId(t.id)}>
                {t.name}
              </button>
            ))}
          </div>
          {subs.length > 0 && (
            <div className="chips sub" role="group" aria-label="Subcategoria">
              {subs.map((c) => (
                <button key={c.id} type="button" className={`chip${categoryId === c.id ? ' on' : ''}`} onClick={() => setCategoryId(c.id)}>
                  {c.name}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="field">
          Quando
          <div className="chips" role="group" aria-label="Data">
            <button type="button" className={`chip${when === 'today' ? ' on' : ''}`} onClick={() => pickWhen('today')}>
              Hoje
            </button>
            <button type="button" className={`chip${when === 'yesterday' ? ' on' : ''}`} onClick={() => pickWhen('yesterday')}>
              Ontem
            </button>
            <button type="button" className={`chip${when === 'other' ? ' on' : ''}`} onClick={() => pickWhen('other')}>
              Outra data
            </button>
          </div>
          {when === 'other' && <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />}
        </div>

        {wallets.length > 1 && <AccountPicker accounts={wallets} value={walletId} onChange={setWalletId} />}

        <ErrorNote message={error} />
        <button type="submit" className="btn primary wide" disabled={busy}>
          {busy ? 'Salvando…' : kind === 'income' ? 'Salvar ganho' : 'Salvar gasto'}
        </button>
        <button type="button" className="link" onClick={onClose}>
          Cancelar
        </button>
      </form>
    </div>
  );
}
