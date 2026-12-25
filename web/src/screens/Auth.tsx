import { startAuthentication } from '@simplewebauthn/browser';
import { useState } from 'react';
import { api, errorMessage, type Session } from '../api';
import { ErrorNote } from '../components';

export function Auth({ onDone }: { onDone: (s: Session) => void }) {
  const [mode, setMode] = useState<'login' | 'register' | 'recover'>('login');
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const supported = typeof window !== 'undefined' && 'PublicKeyCredential' in window;

  async function run(action: () => Promise<void>) {
    if (busy) return;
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

  const tab = mode === 'register' ? 'register' : 'login';

  return (
    <div className="center auth auth-v2">
      <div className="auth-intro"><span className="auth-brand">AppFinance</span><h1>Seu dinheiro, com clareza.</h1><p>Organize suas contas, acompanhe seus gastos e planeje suas metas.</p></div>
      <div className="auth-panel">
      <h2>{mode === "register" ? "Crie sua conta" : mode === "recover" ? "Recupere seu acesso" : "Bem-vindo de volta"}</h2>

      {mode !== 'recover' && (
        <div className="seg" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'login'} className={tab === 'login' ? 'on' : ''} onClick={() => setMode('login')}>
            Entrar
          </button>
          <button type="button" role="tab" aria-selected={tab === 'register'} className={tab === 'register' ? 'on' : ''} onClick={() => setMode('register')}>
            Criar conta
          </button>
        </div>
      )}

      {mode === 'login' ? (
        <>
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
              <input type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required maxLength={178} />
            </label>
            <button type="submit" className="btn primary wide" disabled={busy}>
              {busy ? 'Aguarde…' : 'Entrar'}
            </button>
          </form>
          {supported && (
            <>
              <p className="auth-or small muted">ou</p>
              <button type="button" className="btn wide" disabled={busy} onClick={login}>
                Entrar com Face ID / digital
              </button>
            </>
          )}
          <button type="button" className="link" onClick={() => setMode('recover')}>
            Não consigo entrar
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
          <h2>Não consigo entrar</h2>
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
            void registerWithPassword();
          }}
        >
          <label className="field">
            Seu nome
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={80} />
          </label>
          <label className="field">
            E-mail
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required maxLength={254} />
          </label>
          <label className="field">
            Senha (mínimo 10 letras ou números)
            <input type={showPassword ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required minLength={10} maxLength={128} />
          </label>
          <button type="submit" className="btn primary wide" disabled={busy}>
            {busy ? 'Aguarde…' : 'Criar conta'}
          </button>
          {supported && <p className="small muted">Depois de entrar, você pode ativar o Face ID em Mais › Perfil e segurança.</p>}
        </form>
      )}

      {mode !== "recover" && <button type="button" className="link" aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? "Ocultar senha" : "Mostrar senha"}</button>}
      <ErrorNote message={error} />
      </div>
    </div>
  );
}
