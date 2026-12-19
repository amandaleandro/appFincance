import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api, errorMessage, type Session } from '../api';
import { ErrorNote } from '../components';

export function Auth({ onDone }: { onDone: (s: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window;

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      onDone(await api.get<Session>('/api/me'));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const login = () =>
    run(async () => {
      const { challengeId, options } = await api.post<{ challengeId: string; options: never }>('/api/auth/login/options');
      const response = await startAuthentication({ optionsJSON: options });
      await api.post('/api/auth/login/verify', { challengeId, response });
    });

  const recover = () =>
    run(async () => {
      await api.post('/api/auth/recovery/login', { email: email.trim(), code });
    });

  const register = () =>
    run(async () => {
      const { challengeId, options } = await api.post<{ challengeId: string; options: never }>(
        '/api/auth/register/options',
        { email: email.trim(), displayName: name.trim() },
      );
      const response = await startRegistration({ optionsJSON: options });
      await api.post('/api/auth/register/verify', { challengeId, response });
    });

  return (
    <div className="center auth">
      <h1>Finanças</h1>
      <p className="muted">Entre com Face ID ou a senha do aparelho. Não há senha para lembrar.</p>

      {!supported && <ErrorNote message="Este navegador não suporta passkeys." />}

      {mode === 'login' ? (
        <>
          <button type="button" className="btn primary wide" disabled={busy || !supported} onClick={login}>
            {busy ? 'Aguarde…' : 'Entrar com passkey'}
          </button>
          <button type="button" className="link" onClick={() => setMode('register')}>
            Primeiro acesso? Criar conta
          </button>
          <button type="button" className="link" onClick={() => setMode('recover')}>
            Perdi meus aparelhos
          </button>
        </>
      ) : mode === 'recover' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void recover();
          }}
        >
          <p className="muted">Use seu e-mail e um dos códigos de recuperação. Depois de entrar, cadastre um aparelho novo em Mais, Segurança.</p>
          <label className="field">
            E-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required maxLength={254} />
          </label>
          <label className="field">
            Código de recuperação
            <input value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" required maxLength={64} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy}>
            {busy ? 'Aguarde…' : 'Entrar com o código'}
          </button>
          <button type="button" className="link" onClick={() => setMode('login')}>
            Voltar
          </button>
        </form>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void register();
          }}
        >
          <label className="field">
            Seu nome
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
          </label>
          <label className="field">
            E-mail
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              inputMode="email"
              required
              maxLength={254}
            />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy || !supported}>
            {busy ? 'Aguarde…' : 'Criar passkey'}
          </button>
          <button type="button" className="link" onClick={() => setMode('login')}>
            Já tenho conta
          </button>
        </form>
      )}

      <ErrorNote message={error} />
    </div>
  );
}
