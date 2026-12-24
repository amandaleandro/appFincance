import { startRegistration } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api, errorMessage, type RecoveryStatus, type Session } from '../api';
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

function RecoveryCodes() {
  const status = useLoad(() => api.get<RecoveryStatus>('/api/auth/recovery-codes'), []);
  const [codes, setCodes] = useState<string[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);

  async function generate() {
    if (status.data && status.data.remaining > 0 && !window.confirm('Gerar novos códigos invalida os atuais. Continuar?')) return;
    setBusy(true);
    setError(undefined);
    setCopied(false);
    try {
      const res = await api.post<{ codes: string[] }>('/api/auth/recovery-codes');
      setCodes(res.codes);
      status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!codes) return;
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
    } catch {
      setError('Não consegui copiar. Anote os códigos à mão.');
    }
  }

  return (
    <section className="card stack">
      <h3>Códigos de emergência</h3>
      <p className="muted">
        Se você perder o celular, cada código deixa você entrar uma vez, usando seu e-mail na tela de login. Anote num papel e guarde em casa, fora do celular.
      </p>
      <ErrorNote message={status.error ?? error} />
      {status.data && (
        <p className="small muted">
          {status.data.remaining > 0 ? `${status.data.remaining} código(s) ainda válido(s).` : 'Você ainda não tem códigos.'}
        </p>
      )}
      {codes && (
        <div className="card" role="status">
          <p className="small danger">Estes códigos aparecem só agora. Anote antes de sair desta tela.</p>
          <ul className="list">
            {codes.map((c) => (
              <li key={c}>
                <code className="code">{c}</code>
              </li>
            ))}
          </ul>
          <button type="button" className="btn" onClick={() => void copy()}>
            {copied ? 'Copiado' : 'Copiar todos'}
          </button>
        </div>
      )}
      <button type="button" className="btn" disabled={busy} onClick={() => void generate()}>
        {status.data && status.data.remaining > 0 ? 'Gerar novos códigos' : 'Gerar códigos'}
      </button>
    </section>
  );
}

function Profile({ session, onSession }: { session: Session; onSession: (s: Session) => void }) {
  const [name, setName] = useState(session.user.displayName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ok, setOk] = useState(false);

  async function save() {
    setBusy(true);
    setError(undefined);
    setOk(false);
    try {
      const res = await api.patch<{ user: Session['user'] }>('/api/me', { displayName: name.trim() });
      onSession({ ...session, user: res.user });
      setName(res.user.displayName);
      setOk(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>Como você quer ser chamada(o)</h3>
      <label className="field">
        Seu nome
        <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
      </label>
      <p className="small muted">É o nome que aparece na saudação do app. Seu e-mail de entrada: {session.user.email}</p>
      <ErrorNote message={error} />
      {ok && (
        <p className="note" role="status">
          Nome atualizado.
        </p>
      )}
      <button type="submit" className="btn primary wide" disabled={busy || !name.trim() || name.trim() === session.user.displayName}>
        {busy ? 'Aguarde…' : 'Salvar nome'}
      </button>
    </form>
  );
}

function PasswordSection({ session, onSession }: { session: Session; onSession: (s: Session) => void }) {
  const has = Boolean(session.hasPassword);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ok, setOk] = useState<string>();

  async function save() {
    setBusy(true);
    setError(undefined);
    setOk(undefined);
    try {
      await api.post('/api/auth/password', { password: next, current: has ? current : undefined });
      onSession({ ...session, hasPassword: true });
      setCurrent('');
      setNext('');
      setOk(has ? 'Senha trocada. Os outros aparelhos foram desconectados.' : 'Senha criada. Agora você também entra com e-mail e senha.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current) {
      setError('Digite a senha atual para remover.');
      return;
    }
    if (!window.confirm('Remover a senha? Você continua entrando com o Face ID/digital.')) return;
    setBusy(true);
    setError(undefined);
    setOk(undefined);
    try {
      await api.del('/api/auth/password', { current });
      onSession({ ...session, hasPassword: false });
      setCurrent('');
      setOk('Senha removida.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3>Senha (opcional)</h3>
      <p className="muted">
        {has
          ? 'Você pode entrar com e-mail e senha além do Face ID/digital.'
          : 'Além do Face ID/digital, você pode criar uma senha para entrar em aparelhos que não têm.'}{' '}
        Use pelo menos 10 letras ou números, de preferência uma frase só sua. Se esquecer a senha, entre com o Face ID/digital ou com um código de emergência.
      </p>
      {has && (
        <label className="field">
          Senha atual
          <input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" maxLength={178} />
        </label>
      )}
      <label className="field">
        {has ? 'Nova senha' : 'Senha'}
        <input type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" required minLength={10} maxLength={128} />
      </label>
      <ErrorNote message={error} />
      {ok && (
        <p className="note" role="status">
          {ok}
        </p>
      )}
      <button type="submit" className="btn primary wide" disabled={busy || next.length < 10 || (has && !current)}>
        {busy ? 'Aguarde…' : has ? 'Trocar senha' : 'Criar senha'}
      </button>
      {has && (
        <button type="button" className="link" disabled={busy} onClick={() => void remove()}>
          Remover a senha
        </button>
      )}
    </form>
  );
}

export function Security({ session, onSession }: { session: Session; onSession: (s: Session) => void }) {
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
      <h2>Perfil e segurança</h2>
      <Profile session={session} onSession={onSession} />
      <PasswordSection session={session} onSession={onSession} />
      <section className="card stack">
      <h3>Celulares e computadores que entram na sua conta</h3>
      <p className="muted">
        Cada celular ou computador entra com o próprio Face ID ou digital. Cadastre um segundo (iPad, outro celular) para não ficar sem acesso se perder o principal.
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
      {only && list.data && <p className="small muted">Com um só aparelho, não dá para removê-lo.</p>}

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
          Abra o app no aparelho novo, entre (ou use um aparelho já logado) e toque aqui.
        </p>
      </form>
      </section>

      <RecoveryCodes />
    </>
  );
}
