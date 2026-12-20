import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

function CalendarLink() {
  const status = useLoad(() => api.get<{ active: boolean }>('/api/calendar-link'), []);
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function make() {
    setBusy(true);
    setError(undefined);
    try {
      const r = await api.post<{ path: string }>('/api/calendar-link', {});
      setUrl(`${window.location.origin}${r.path}`);
      status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    if (!window.confirm('Desligar o link? O calendário do iPhone deixa de atualizar.')) return;
    setBusy(true);
    try {
      await api.del('/api/calendar-link');
      setUrl(undefined);
      status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack-tight">
      <strong>Agenda no Calendário do iPhone</strong>
      <p className="small muted">
        As contas a pagar e os valores a receber aparecem como eventos de dia inteiro no app Calendário, com um aviso às 9h do dia do vencimento. Atualiza sozinho.
      </p>
      <ErrorNote message={error ?? status.error} />
      {url ? (
        <>
          <a className="btn primary wide" href={url.replace(/^https?:/, 'webcal:')}>
            Adicionar ao Calendário
          </a>
          <button
            type="button"
            className="btn"
            onClick={() => {
              void navigator.clipboard?.writeText(url).then(() => setCopied(true));
            }}
          >
            {copied ? 'Link copiado' : 'Copiar o link'}
          </button>
          <p className="small muted">Este link dá acesso aos nomes e valores dos seus vencimentos. Não compartilhe. Ele só aparece agora; se perder, gere outro.</p>
        </>
      ) : (
        <button type="button" className="btn primary wide" disabled={busy} onClick={() => void make()}>
          {status.data?.active ? 'Gerar um link novo' : 'Gerar link do calendário'}
        </button>
      )}
      {status.data?.active && (
        <button type="button" className="link danger" disabled={busy} onClick={() => void revoke()}>
          Desligar o link
        </button>
      )}
      {status.data?.active && !url && <p className="small muted">Já existe um link ativo. Gerar um novo desliga o anterior.</p>}
    </section>
  );
}

export function Reminders() {
  return (
    <>
      <h2>Lembretes e calendário</h2>
      <CalendarLink />
    </>
  );
}
