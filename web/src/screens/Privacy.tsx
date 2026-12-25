import { useState } from 'react';
import { api, errorMessage } from '../api';
import { ErrorNote } from '../components';

export function Privacy() {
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
        Os seus lançamentos são seus. O acesso à conta é só com o seu Face ID/digital ou a sua senha, e cada pessoa enxerga apenas os próprios dados.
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
        <li>
          <a className="row" href="/api/export" download>
            <span className="grow">
              <span>Tudo (arquivo JSON)</span>
              <span className="small muted">Lançamentos, vencimentos, metas, investimentos e categorias</span>
            </span>
          </a>
        </li>
      </ul>

      <section className="card stack danger-zone">
      <h3>Apagar minha conta</h3>
      <p className="muted">
        Apaga a conta e todos os dados, e não tem como desfazer. Baixe o que quiser antes. Para confirmar, digite APAGAR.
      </p>
      <ErrorNote message={error} />
      <label className="field">
        Confirmação
        <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoCapitalize="characters" autoComplete="off" />
      </label>
      <button type="button" className="btn danger-btn wide" disabled={busy || confirm !== 'APAGAR'} onClick={() => void erase()}>
        Apagar tudo para sempre
      </button>
      </section>
    </>
  );
}
