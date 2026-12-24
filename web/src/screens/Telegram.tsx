import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

type Status = { available: boolean; linked: boolean; botUsername: string | null; message: string };
type Code = { code: string; expiresInMinutes: number; steps: string[] };

export function Telegram() {
  const status = useLoad(() => api.get<Status>('/api/telegram'), []);
  const [code, setCode] = useState<Code>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const s = status.data;

  async function make() {
    setBusy(true);
    setError(undefined);
    try {
      setCode(await api.post<Code>('/api/telegram/link-code', {}));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    if (!window.confirm('Desconectar o Telegram? O bot para de anotar seus gastos.')) return;
    setBusy(true);
    try {
      await api.del('/api/telegram');
      setCode(undefined);
      status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Telegram</h2>
      <p className="muted">Anote um gasto ou ganho mandando uma mensagem, sem abrir o app.</p>
      <ErrorNote message={error ?? status.error} />

      {s && !s.available && (
        <section className="card stack-tight">
          <strong>Ainda não está ligado</strong>
          <p className="small muted">O bot precisa ser ativado uma vez no servidor. Depois disso, você conecta por aqui.</p>
        </section>
      )}

      {s?.available && (
        <section className="card stack-tight">
          <strong>{s.linked ? 'Conectado' : 'Conecte o Telegram'}</strong>
          <p className="small muted">{s.message}</p>
          {code ? (
            <>
              <ol className="steps small">
                <li>Abra o Telegram e procure {s.botUsername ? `por @${s.botUsername}` : 'o bot do app'}.</li>
                <li>Toque em Iniciar.</li>
                <li>
                  <span>
                    Envie este código: <code className="code code-big">{code.code}</code>
                  </span>
                </li>
              </ol>
              <p className="small muted">Vale por {code.expiresInMinutes} minutos e só funciona uma vez.</p>
            </>
          ) : (
            <button type="button" className="btn primary wide" disabled={busy} onClick={() => void make()}>
              {s.linked ? 'Conectar outro Telegram' : 'Gerar código de conexão'}
            </button>
          )}
          {s.linked && (
            <button type="button" className="link danger" disabled={busy} onClick={() => void disconnect()}>
              Desconectar
            </button>
          )}
        </section>
      )}

      <section className="card stack-tight">
        <strong>O que dá para mandar</strong>
        <ul className="plain small">
          <li>“gastei 35,90 no mercado”</li>
          <li>“recebi 250 aula da Marina”</li>
          <li>“paguei 40 uber ontem”</li>
          <li>“saldo”, “resumo” ou “desfazer”</li>
        </ul>
        <p className="small muted">O Telegram não é criptografado de ponta a ponta. Por isso o bot nunca pede senha nem dados do banco, só valor e descrição.</p>
      </section>
    </>
  );
}
