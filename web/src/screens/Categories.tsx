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
  const rules = useLoad(() => api.get<{ items: { id: string; pattern: string; categoryName: string }[] }>('/api/category-rules'), [version]);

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

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const line = (c: Category, top: boolean) =>
    editing === c.id ? (
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await api.patch(`/api/categories/${c.id}`, { name: draft.trim() });
            setEditing(null);
          });
        }}
      >
        <label className="field">
          Nome
          <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={60} required autoFocus />
        </label>
        <div className="actions">
        <button type="submit" className="btn primary" disabled={busy}>
          Salvar
        </button>
        <button
          type="button"
          className="link tiny"
          onClick={() => setEditing(null)}
        >
          Cancelar
        </button>
        <button
          type="button"
          className="link tiny"
          disabled={busy}
          onClick={() => {
            if (!window.confirm(`Apagar "${c.name}"? Os lançamentos continuam, só ficam sem categoria.`)) return;
            void run(async () => {
              await api.del(`/api/categories/${c.id}`);
              setEditing(null);
            });
          }}
        >
          Apagar
        </button>
        </div>
      </form>
    ) : (
      <button
        type="button"
        className="row"
        onClick={() => {
          setEditing(c.id);
          setDraft(c.name);
        }}
        aria-label={`Editar ${c.name}`}
      >
        {top ? <strong className="grow">{c.name}</strong> : <span className="grow small">{c.name}</span>}
        <span className="small muted">Editar</span>
      </button>
    );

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
            {line(t, true)}
            {items.filter((c) => c.parentId === t.id).map((c) => (
              <div key={c.id} className="sub">
                {line(c, false)}
              </div>
            ))}
            {items.every((c) => c.parentId !== t.id) && <span className="small muted">sem subcategorias</span>}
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

      {(rules.data?.items.length ?? 0) > 0 && (
        <>
          <h3>O que o app aprendeu com você</h3>
          <p className="small muted">Quando uma descrição parecida aparece no extrato, a categoria já vem escolhida.</p>
          <ul className="list">
            {rules.data!.items.map((r) => (
              <li key={r.id} className="row">
                <span className="grow">
                  <span>{r.pattern}</span>
                  <span className="small muted">→ {r.categoryName}</span>
                </span>
                <button type="button" className="link" disabled={busy} onClick={() => void run(() => api.del(`/api/category-rules/${r.id}`))}>
                  Esquecer
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
