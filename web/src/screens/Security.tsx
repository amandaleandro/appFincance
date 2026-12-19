import { startRegistration } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

interface Credential {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

function day(iso: string | null): string {
  if (!iso) return 'nunca';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export function Security() {
  const list = useLoad(() => api.get<{ items: Credential[] }>('/api/auth/credentials'), []);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ok, setOk] = useState<string>();

  async function add() {
    setBusy(true);
    setError(undefined);
    setOk(undefined);
    try {
      const { challengeId, options } = await api.post<{ challengeId: string; options: never }>(
        '/api/auth/credentials/options',
      );
      const response = await startRegistration({ optionsJSON: options });
      await api.post('/api/auth/credentials/verify', { challengeId, response, label: label.trim() || undefined });
      setLabel('');
      setOk('Aparelho adicionado.');
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(c: Credential) {
    if (!window.confirm(`Remover "${c.label}"? Esse aparelho não poderá mais entrar.`)) return;
    setError(undefined);
    setOk(undefined);
    try {
      await api.del(`/api/auth/credentials/${encodeURIComponent(c.id)}`);
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  const only = (list.data?.items.length ?? 0) <= 1;

  return (
    <>
      <h2>Segurança</h2>
      <p className="muted">
        Cada aparelho tem a própria passkey. Cadastre um segundo (iPad, outro celular) para não ficar sem acesso se
        perder o principal.
      </p>
      <ErrorNote message={list.error ?? error} />
      {ok && (
        <p className="note" role="status">
          {ok}
        </p>
      )}

      <ul className="list">
        {list.data?.items.map((c) => (
          <li key={c.id}>
            <div className="row static">
              <span className="grow">
                <span>{c.label}</span>
                <span className="small muted">
                  Criada em {day(c.createdAt)} · último uso {day(c.lastUsedAt)}
                </span>
              </span>
              <button type="button" className="link" disabled={only} onClick={() => remove(c)}>
                Remover
              </button>
            </div>
          </li>
        ))}
      </ul>
      {only && list.data && <p className="small muted">Com uma só passkey, a remoção fica bloqueada.</p>}

      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label className="field">
          Nome do aparelho (opcional)
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} placeholder="iPad da Larissa" />
        </label>
        <button type="submit" className="btn primary wide" disabled={busy}>
          {busy ? 'Aguarde…' : 'Adicionar este aparelho'}
        </button>
        <p className="small muted">
          Abra o app no aparelho novo, entre com uma passkey existente (ou use um aparelho já logado) e toque aqui.
        </p>
      </form>
    </>
  );
}
