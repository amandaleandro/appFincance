import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api, errorMessage, type Session } from '../api';
import { ErrorNote } from '../components';

export function Auth({ onDone }: { onDone: (s: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'recover' | 'password'>('login');
  const [password, setPassword] = useState('');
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

  const passwordLogin = () =>
    run(async () => {
      await api.post('/api/auth/password/login', { email: email.trim(), password });
    });

  const registerWithPassword = () =>
    run(async () => {
      await api.post('/api/auth/password/register', { email: email.trim(), displayName: name.trim(), password });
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
      <p className="muted">Entre com o Face ID ou a digital do seu celular. É rápido e seguro. Se preferir, dá para usar e-mail e senha.</p>

      {!supported && <ErrorNote message="Este navegador não consegue usar Face ID ou digital. No iPhone, abra pelo Safari; no Android, pelo Chrome. Ou entre com e-mail e senha." />}

      {mode === 'login' ? (
        <>
          <button type="button" className="btn primary wide" disabled={busy || !supported} onClick={login}>
            {busy ? 'Aguarde…' : 'Entrar com Face ID / digital'}
          </button>
          <button type="button" className="link" onClick={() => setMode('password')}>
            Entrar com e-mail e senha
          </button>
          <button type="button" className="link" onClick={() => setMode('register')}>
            Primeiro acesso? Criar conta
          </button>
          <button type="button" className="link" onClick={() => setMode('recover')}>
            Perdi o celular ou não consigo entrar
          </button>
        </>
      ) : mode === 'password' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void passwordLogin();
          }}
        >
          <label className="field">
            E-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" inputMode="email" required maxLength={254} />
          </label>
          <label className="field">
            Senha
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required maxLength={178} />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy}>
            {busy ? 'Aguarde…' : 'Entrar'}
          </button>
          <button type="button" className="link" onClick={() => setMode('login')}>
            Voltar
          </button>
        </form>
      ) : mode === 'recover' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void recover();
          }}
        >
          <p className="muted">Digite seu e-mail e um dos códigos de emergência que você guardou quando criou a conta. Depois de entrar, cadastre o celular novo em Mais › Perfil e segurança.</p>
          <label className="field">
            E-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required maxLength={254} />
          </label>
          <label className="field">
            Código de emergência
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
            {busy ? 'Aguarde…' : 'Criar minha conta com Face ID (recomendado)'}
          </button>
          <p className="small muted">Prefere usar senha? Preencha abaixo (mínimo 10 letras ou números).</p>
          <label className="field">
            Senha (opcional)
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" minLength={10} maxLength={128} />
          </label>
          <button
            type="button"
            className="btn wide"
            disabled={busy || !name.trim() || !email.trim() || password.length < 10}
            onClick={() => void registerWithPassword()}
          >
            Criar conta com senha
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
