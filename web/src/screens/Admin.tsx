import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

type Overview = {
  users: { total: number; blocked: number; admins: number; newLast7Days: number; activeLast7Days: number; withPasskey: number; withPassword: number };
  system: { database: string; telegram: string; metrics: string; uptimeSeconds: number; nodeVersion: string };
};
type Row = { id: string; email: string; displayName: string; createdAt: string; isAdmin: boolean; blockedAt: string | null; lastSeenAt: string | null; passkeys: number; hasPassword: boolean };

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : 'nunca');
function uptime(s: number) {
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.round(s / 3600)} h`;
  return `${Math.round(s / 86400)} dias`;
}

export function Admin() {
  const [q, setQ] = useState('');
  const overview = useLoad(() => api.get<Overview>('/api/admin/overview'), []);
  const list = useLoad(() => api.get<{ items: Row[] }>(`/api/admin/users?q=${encodeURIComponent(q.trim())}`), [q]);
  const [open, setOpen] = useState<string>();
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();
  const [codes, setCodes] = useState<{ email: string; codes: string[] }>();
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    setInfo(undefined);
    try {
      await fn();
      overview.reload();
      list.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }
  const block = (u: Row) => run(async () => setInfo((await api.post<{ message: string }>(`/api/admin/users/${u.id}/block`)).message));
  const unblock = (u: Row) => run(async () => setInfo((await api.post<{ message: string }>(`/api/admin/users/${u.id}/unblock`)).message));
  const recover = (u: Row) => {
    if (!window.confirm(`Gerar códigos novos para ${u.email}? Os antigos deixam de valer. Só entregue depois de confirmar quem é a pessoa.`)) return;
    return run(async () => setCodes({ email: u.email, codes: (await api.post<{ codes: string[] }>(`/api/admin/users/${u.id}/recovery-codes`)).codes }));
  };
  const remove = (u: Row) => {
    const typed = window.prompt(`Apagar a conta e todos os dados de ${u.email}? Isso não tem volta. Digite o e-mail para confirmar.`);
    if (!typed) return;
    return run(async () => {
      await api.del(`/api/admin/users/${u.id}`, { confirm: typed });
      setOpen(undefined);
      setInfo('Conta apagada.');
    });
  };

  const o = overview.data;
  return (
    <>
      <h2>Administração</h2>
      <p className="muted">Você vê quem tem conta e como o sistema está. Valores, lançamentos e categorias de ninguém aparecem aqui.</p>
      <ErrorNote message={error ?? overview.error ?? list.error} />
      {info && <p className="small">{info}</p>}

      {o && (
        <section className="card stack-tight">
          <strong>Resumo</strong>
          <ul className="plain small">
            <li className="between"><span>Contas</span><b>{o.users.total}</b></li>
            <li className="between"><span>Entraram nos últimos 7 dias</span><b>{o.users.activeLast7Days}</b></li>
            <li className="between"><span>Novas nos últimos 7 dias</span><b>{o.users.newLast7Days}</b></li>
            <li className="between"><span>Bloqueadas</span><b>{o.users.blocked}</b></li>
            <li className="between"><span>Banco de dados</span><b>{o.system.database === 'ok' ? 'No ar' : 'Fora do ar'}</b></li>
            <li className="between"><span>Bot do Telegram</span><b>{o.system.telegram === 'ligado' ? 'Ligado' : 'Desligado'}</b></li>
            <li className="between"><span>Monitoramento</span><b>{o.system.metrics === 'ligado' ? 'Ligado' : 'Desligado'}</b></li>
            <li className="between"><span>Servidor no ar há</span><b>{uptime(o.system.uptimeSeconds)}</b></li>
          </ul>
        </section>
      )}

      {codes && (
        <section className="card stack-tight">
          <strong>Códigos de {codes.email}</strong>
          <p className="small muted">Aparecem só agora. Entregue por um canal seguro e feche.</p>
          <ul className="plain">
            {codes.codes.map((c) => (
              <li key={c}>
                <code className="code">{c}</code>
              </li>
            ))}
          </ul>
          <button type="button" className="btn wide" onClick={() => setCodes(undefined)}>
            Fechar e esconder
          </button>
        </section>
      )}

      <label className="field">
        <span className="small muted">Buscar conta</span>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="e-mail ou nome" maxLength={80} />
      </label>

      <ul className="list">
        {list.data?.items.map((u) => (
          <li key={u.id}>
            <button type="button" className="row" onClick={() => setOpen(open === u.id ? undefined : u.id)}>
              <span className="grow">
                <span>{u.displayName || u.email}</span>
                <span className="small muted">{u.email}</span>
              </span>
              {u.blockedAt && <span className="chip overdue">Bloqueada</span>}
              {u.isAdmin && <span className="chip">Admin</span>}
            </button>
            {open === u.id && (
              <div className="stack-tight">
                <p className="small muted">
                  Criada em {day(u.createdAt)}. Último acesso: {day(u.lastSeenAt)}. Entra com {u.passkeys > 0 ? 'Face ID' : ''}
                  {u.passkeys > 0 && u.hasPassword ? ' e ' : ''}
                  {u.hasPassword ? 'senha' : ''}
                  {u.passkeys === 0 && !u.hasPassword ? 'códigos de recuperação' : ''}.
                </p>
                {u.isAdmin ? (
                  <p className="small muted">Contas de administrador não são alteradas por aqui.</p>
                ) : (
                  <>
                    {u.blockedAt ? (
                      <button type="button" className="btn wide" disabled={busy} onClick={() => void unblock(u)}>
                        Liberar conta
                      </button>
                    ) : (
                      <>
                        <button type="button" className="btn wide" disabled={busy} onClick={() => void block(u)}>
                          Bloquear e desconectar
                        </button>
                        <button type="button" className="btn wide" disabled={busy} onClick={() => void recover(u)}>
                          Gerar códigos de recuperação
                        </button>
                      </>
                    )}
                    <button type="button" className="link danger" disabled={busy} onClick={() => void remove(u)}>
                      Apagar conta (pedido da pessoa)
                    </button>
                  </>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      {list.data && list.data.items.length === 0 && <p className="muted">Nenhuma conta encontrada.</p>}
    </>
  );
}
