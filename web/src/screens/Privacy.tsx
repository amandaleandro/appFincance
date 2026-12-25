import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';

export function Privacy({ isOwner }: { isOwner: boolean }) {
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function erase() {
    setBusy(true);
    setError(undefined);
    try {
      await api.del('/api/me', { confirm: 'APAGAR' });
      window.location.reload();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Meus dados</h2>
      <p className="muted lead">
        {isOwner && 'Os seus lançamentos são seus. '}O acesso à conta é só com o seu Face ID/digital ou a sua senha, e {isOwner ? 'só você e quem você convidar em Equipe veem os seus dados.' : 'os lançamentos são de quem convidou você.'}
        Não vendemos nem compartilhamos nada. O app não pede senha do banco: o extrato é você quem envia.
      </p>

      <h3>Baixar o que está guardado</h3>
      <ul className="list">
        <li>
          <a className="row" href="/api/export?format=csv" download>
            <span className="grow">
              <span>Lançamentos (planilha CSV)</span>
              <span className="small muted">Abre no Excel ou no Planilhas</span>
            </span>
          </a>
        </li>
        {isOwner && (
          <li>
            <a className="row" href="/api/export" download>
              <span className="grow">
                <span>Tudo (arquivo JSON)</span>
                <span className="small muted">Lançamentos, vencimentos, metas, investimentos e categorias</span>
              </span>
            </a>
          </li>
        )}
      </ul>

      <section className="card stack danger-zone">
      <h3>{isOwner ? 'Apagar minha conta' : 'Apagar meu login'}</h3>
      <p className="muted">
        {isOwner
          ? 'Apaga a conta, todos os dados e os logins da equipe, e não tem como desfazer. Baixe o que quiser antes.'
          : 'Apaga só o seu login. Os lançamentos continuam com quem convidou você.'}{' '}
        Para confirmar, digite APAGAR.
      </p>
      <ErrorNote message={error} />
      <label className="field">
        Confirmação
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoCapitalize="characters" autoComplete="off" />
      </label>
      <button type="button" className="btn danger-btn wide" disabled={busy || confirm !== 'APAGAR'} onClick={() => void erase()}>
        {isOwner ? 'Apagar tudo para sempre' : 'Apagar meu login'}
      </button>
      </section>
    </>
  );
}
