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
      <strong>Vencimentos no Calendário do iPhone</strong>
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

function urlBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

function PushReminders() {
  const status = useLoad(() => api.get<{ devices: number }>('/api/push/status'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [here, setHere] = useState<boolean>();

  // este aparelho já está inscrito?
  useLoad(async () => {
    if (!supported()) return null;
    const reg = await navigator.serviceWorker.ready;
    setHere(!!(await reg.pushManager.getSubscription()));
    return null;
  }, []);

  async function enable() {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') throw new Error('As notificações não foram permitidas. Ajustes › Notificações › Finanças.');
      const { publicKey } = await api.get<{ publicKey: string }>('/api/push/key');
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(publicKey) }));
      const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      await api.post('/api/push/subscribe', { endpoint: json.endpoint, keys: json.keys });
      setHere(true);
      setInfo('Pronto! Vou avisar de manhã quando houver conta vencendo.');
      status.reload();
    } catch (err) {
      setError(err instanceof Error && !('status' in err) ? err.message : errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function disable() {
    setBusy(true);
    setError(undefined);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api.del('/api/push/subscribe', { endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setHere(false);
      setInfo(undefined);
      status.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      await api.post('/api/push/test', {});
      setInfo('Enviei um teste. Ele deve aparecer em instantes.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card stack-tight">
      <strong>Aviso de conta vencendo</strong>
      <p className="small muted">
        Uma notificação por dia, por volta das 9h, quando houver conta a pagar vencendo hoje, amanhã ou atrasada há poucos dias. Sem aviso nos dias sem nada para pagar.
      </p>
      {!supported() || !standalone() ? (
        <p className="small">
          No iPhone, as notificações só funcionam com o app instalado: no Safari, toque em Compartilhar › Adicionar à Tela de Início, abra o app por esse ícone e volte aqui. Precisa do iOS 16.4 ou mais novo.
        </p>
      ) : (
        <>
          <ErrorNote message={error ?? status.error} />
          {info && <p className="small ok" role="status">{info}</p>}
          {here ? (
            <>
              <button type="button" className="btn" disabled={busy} onClick={() => void test()}>
                Enviar uma notificação de teste
              </button>
              <button type="button" className="link danger" disabled={busy} onClick={() => void disable()}>
                Desligar neste aparelho
              </button>
            </>
          ) : (
            <button type="button" className="btn primary wide" disabled={busy || here === undefined} onClick={() => void enable()}>
              Ligar os avisos neste aparelho
            </button>
          )}
        </>
      )}
    </section>
  );
}

function QuickAddHelp() {
  const base = window.location.origin;
  return (
    <section className="card stack-tight">
      <h3>Lançar rápido pelo Atalhos do iPhone</h3>
      <p className="muted">
        No app Atalhos, crie um atalho com a ação “Abrir URLs” e use um destes endereços. O app abre o lançamento já
        preenchido e você só confirma.
      </p>
      <p className="small">
        Gasto: <code className="code">{base}/?novo=gasto&amp;valor=25,90&amp;desc=Padaria</code>
      </p>
      <p className="small">
        Ganho: <code className="code">{base}/?novo=ganho&amp;valor=150&amp;desc=Aula</code>
      </p>
      <p className="small muted">Dá para usar “Perguntar a cada vez” no valor e na descrição do atalho.</p>
    </section>
  );
}

export function Reminders() {
  return (
    <>
      <h2>Lembretes e calendário</h2>
      <PushReminders />
      <CalendarLink />
      <QuickAddHelp />
    </>
  );
}
