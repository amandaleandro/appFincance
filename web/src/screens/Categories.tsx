import { useState } from 'react';
import { api, errorMessage, type Category } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

export function Categories({ onChanged }: { onChanged: () => void }) {
  const [version, setVersion] = useState(0);
  const data = useLoad(() => api.get<{ items: Category[] }>('/api/categories'), [version]);
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [name, setName] = useState('');
  const [parentId, setParentId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();

  const items = data.data?.items ?? [];
  const tops = items.filter((c) => c.kind === kind && c.parentId === null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      await action();
      setVersion((v) => v + 1);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Categorias</h2>
      <p className="small muted">Organize seus lançamentos em categorias e subcategorias. O orçamento vale para a categoria inteira, com as subcategorias dentro.</p>
      <ErrorNote message={data.error ?? error} />
      {info && <p className="note">{info}</p>}

      <div className="seg" role="group" aria-label="Tipo">
        <button type="button" className={kind === 'expense' ? 'active expense' : ''} onClick={() => { setKind('expense'); setParentId(''); }}>
          Saídas
        </button>
        <button type="button" className={kind === 'income' ? 'active income' : ''} onClick={() => { setKind('income'); setParentId(''); }}>
          Entradas
        </button>
      </div>

      <ul className="list">
        {tops.map((t) => (
          <li key={t.id} className="pad stack-tight">
            <strong>{t.name}</strong>
            <span className="small muted">
              {items.filter((c) => c.parentId === t.id).map((c) => c.name).join(' · ') || 'sem subcategorias'}
            </span>
          </li>
        ))}
      </ul>

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.post('/api/categories', { name: name.trim(), kind, parentId: parentId || null });
            setName('');
          });
        }}
      >
        <strong>Nova {parentId ? 'subcategoria' : 'categoria'}</strong>
        <label className="field">
          Nome
          <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} placeholder="Ex.: Academia, Pets, Streaming" />
        </label>
        <label className="field">
          Dentro de
          <select value={parentId} onChange={(e) => setParentId(e.target.value)}>
            <option value="">Nenhuma (categoria nova)</option>
            {tops.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="btn primary wide" disabled={busy}>
          Adicionar
        </button>
      </form>

      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() =>
          void run(async () => {
            const r = await api.post<{ added: number }>('/api/categories/defaults', {});
            setInfo(r.added === 0 ? 'Você já tem todas as categorias sugeridas.' : `${r.added} categoria(s) sugerida(s) adicionada(s).`);
          })
        }
      >
        Adicionar as categorias sugeridas
      </button>
      <p className="small muted">Cria o que falta (Mercado, Farmácia, Combustível…) sem mexer no que você já tem. Com elas, o app sugere a categoria ao importar o extrato.</p>
    </>
  );
}
