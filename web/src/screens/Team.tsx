import { useState } from 'react';
import { api, errorMessage, type Team as TeamData, type TeamMember, type TeamRole } from '../api';
import { appName, inviteLink } from '../brand';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

const ROLE: Record<TeamRole, string> = { editor: 'Vê e lança', viewer: 'Só vê' };
const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

function RolePicker({ value, onChange, disabled, name }: { value: TeamRole; onChange: (r: TeamRole) => void; disabled?: boolean; name: string }) {
  return (
    <div className="seg" role="radiogroup" aria-label={name}>
      {(['editor', 'viewer'] as const).map((r) => (
        <button key={r} type="button" role="radio" aria-checked={value === r} className={value === r ? 'on' : ''} disabled={disabled} onClick={() => value !== r && onChange(r)}>
          {ROLE[r]}
        </button>
      ))}
    </div>
  );
}

/** Equipe: quem mais entra com o próprio login e vê os mesmos dados. Só o dono da conta abre esta tela. */
export function Team() {
  const team = useLoad(() => api.get<TeamData>('/api/team'), []);
  const [label, setLabel] = useState('');
  const [role, setRole] = useState<TeamRole>('editor');
  const [link, setLink] = useState<{ label: string; url: string }>();
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
      team.reload();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const create = () =>
    run(async () => {
      const { token } = await api.post<{ token: string }>('/api/team/invites', { label: label.trim(), role });
      setLink({ label: label.trim(), url: inviteLink(window.location.origin, token) });
      setCopied(false);
      setLabel('');
    });

  async function share(l: { label: string; url: string }) {
    const text = `Oi, ${l.label}! Este é o seu convite para entrar no ${appName()}. Ele vale por 7 dias e só funciona uma vez: ${l.url}`;
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        setCopied(true);
      }
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) setError('Não consegui copiar. Selecione o link e copie à mão.');
    }
  }

  const remove = (m: TeamMember) => {
    if (!window.confirm(`Tirar ${m.displayName} da equipe? O acesso acaba na hora. O que essa pessoa lançou continua aqui.`)) return;
    return run(async () => {
      await api.del(`/api/team/members/${m.id}`);
      setOpen(undefined);
    });
  };

  return (
    <>
      <h2>Equipe</h2>
      <p className="muted lead">Cada pessoa entra com o próprio e-mail e senha e vê os mesmos lançamentos, contas e vencimentos que você.</p>
      <ErrorNote message={error ?? team.error} />

      {link && (
        <section className="card stack" role="status">
          <h3>Convite de {link.label}</h3>
          <p className="small danger">O link aparece só agora. Mande para a pessoa antes de sair desta tela.</p>
          <code className="code">{link.url}</code>
          <button type="button" className="btn primary wide" onClick={() => void share(link)}>
            {copied ? 'Copiado' : 'Enviar convite'}
          </button>
        </section>
      )}

      {team.data && team.data.members.length > 0 && (
        <>
          <h3>Pessoas</h3>
          <ul className="list">
            {team.data.members.map((m) => (
              <li key={m.id}>
                <button type="button" className="row" aria-expanded={open === m.id} onClick={() => setOpen(open === m.id ? undefined : m.id)}>
                  <span className="grow">
                    <span>{m.displayName}</span>
                    <span className="small muted">{m.email}</span>
                  </span>
                  <span className="chip">{ROLE[m.role]}</span>
                </button>
                {open === m.id && (
                  <div className="stack team-actions">
                    <p className="small muted">{m.lastSeenAt ? `Último acesso em ${day(m.lastSeenAt)}.` : 'Sem acesso aberto agora.'}</p>
                    <RolePicker
                      name={`Permissão de ${m.displayName}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(r) =>
                        void run(async () => {
                          await api.patch(`/api/team/members/${m.id}`, { role: r });
                        })
                      }
                    />
                    <button type="button" className="link danger" disabled={busy} onClick={() => void remove(m)}>
                      Tirar da equipe
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {team.data && team.data.invites.length > 0 && (
        <>
          <h3>Convites sem resposta</h3>
          <ul className="list">
            {team.data.invites.map((i) => (
              <li key={i.id} className="row">
                <span className="grow">
                  <span>{i.label}</span>
                  <span className="small muted">
                    {ROLE[i.role]}. Vale até {day(i.expiresAt)}
                  </span>
                </span>
                <button type="button" className="link danger" disabled={busy} aria-label={`Cancelar convite de ${i.label}`} onClick={() => void run(() => api.del(`/api/team/invites/${i.id}`))}>
                  Cancelar
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <h3>Convidar alguém</h3>
        <label className="field">
          Nome da pessoa
          <input value={label} onChange={(e) => setLabel(e.target.value)} required maxLength={80} autoComplete="off" />
        </label>
        <RolePicker name="Permissão" value={role} onChange={setRole} />
        <p className="small muted">
          {role === 'editor' ? 'Pode lançar, corrigir e apagar. Não mexe na equipe nem apaga a conta.' : 'Vê tudo e baixa a planilha, mas não altera nada. Bom para o contador.'}
        </p>
        <button type="submit" className="btn primary wide" disabled={busy || !label.trim()}>
          {busy ? 'Aguarde…' : 'Criar convite'}
        </button>
      </form>
    </>
  );
}
