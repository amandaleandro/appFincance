import { useState } from 'react';
import { api, errorMessage, type Category, type Tx } from '../api';
import { CategorySelect, ErrorNote } from '../components';
import { parseBRL } from '../format';

export function EditTx({ tx, categories, onSaved, onDelete }: { tx: Tx; categories: Category[]; onSaved: () => void; onDelete: () => void }) {
  const locked = tx.source === 'charge' || tx.source === 'installment';
  const [kind, setKind] = useState(tx.kind);
  const [amount, setAmount] = useState((tx.amountCents / 100).toFixed(2).replace('.', ','));
  const [date, setDate] = useState(tx.occurredOn);
  const [description, setDescription] = useState(tx.description);
  const [categoryId, setCategoryId] = useState(tx.categoryId ?? '');
  const [taught, setTaught] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const cents = parseBRL(amount);
    if (!locked && (cents === null || cents <= 0)) return setError('Confira o valor.');
    setBusy(true);
    setError(undefined);
    try {
      const body: Record<string, unknown> = {};
      if (!locked) {
        if (cents !== tx.amountCents) body.amountCents = cents;
        if (date !== tx.occurredOn) body.occurredOn = date;
        if (kind !== tx.kind) body.kind = kind;
        if (description.trim() !== tx.description) body.description = description.trim();
      }
      const newCat = categoryId || null;
      if (newCat !== tx.categoryId || (body.kind && newCat)) body.categoryId = newCat;
      if (Object.keys(body).length > 0) await api.patch(`/api/transactions/${tx.id}`, body);
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function teach() {
    setError(undefined);
    try {
      await api.post('/api/category-rules', { transactionId: tx.id });
      setTaught(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <form className="pad stack" onSubmit={save}>
      <ErrorNote message={error} />
      {!locked && (
        <>
          <div className="seg" role="group" aria-label="Tipo">
            <button type="button" className={kind === 'expense' ? 'active expense' : ''} onClick={() => { setKind('expense'); setCategoryId(''); }}>
              Saída
            </button>
            <button type="button" className={kind === 'income' ? 'active income' : ''} onClick={() => { setKind('income'); setCategoryId(''); }}>
              Entrada
            </button>
          </div>
          <label className="field">
            Valor
            <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          </label>
          <label className="field">
            Descrição
            <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} />
          </label>
          <label className="field">
            Data
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>
        </>
      )}
      <label className="field">
        Categoria
        <CategorySelect categories={categories} kind={kind} value={categoryId} onChange={setCategoryId} />
      </label>
      {locked && (
        <p className="small muted">
          Veio de {tx.source === 'installment' ? 'uma parcela da Agenda' : 'uma cobrança paga'}. Valor e data se corrigem lá; aqui só a categoria.
        </p>
      )}
      <button type="submit" className="btn primary wide" disabled={busy}>
        Salvar
      </button>
      {tx.categoryId && tx.categoryId === (categoryId || null) && tx.description && (
        <button type="button" className="btn" disabled={taught} onClick={() => void teach()}>
          {taught ? 'Combinado! Vou lembrar' : 'Sempre classificar assim'}
        </button>
      )}
      {!locked && (
        <button type="button" className="btn danger-btn" onClick={onDelete}>
          Apagar lançamento
        </button>
      )}
    </form>
  );
}
