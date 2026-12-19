import { useState } from 'react';
import type { Wallet } from '../api';
import { Import } from './Import';
import { Security } from './Security';

type View = 'menu' | 'import' | 'security';

export function More({ wallets, onChanged }: { wallets: Wallet[]; onChanged: () => void }) {
  const [view, setView] = useState<View>('menu');

  if (view === 'menu') {
    return (
      <>
        <h2>Mais</h2>
        <ul className="list">
          <li>
            <button type="button" className="row" onClick={() => setView('import')}>
              <span className="grow">
                <span>Importar extrato</span>
                <span className="small muted">OFX ou CSV do Nubank, com conciliação</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('security')}>
              <span className="grow">
                <span>Segurança</span>
                <span className="small muted">Passkeys e aparelhos</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>
        </ul>
      </>
    );
  }
  return (
    <>
      <button type="button" className="link" onClick={() => setView('menu')}>
        ‹ Mais
      </button>
      {view === 'import' && <Import wallets={wallets} onChanged={onChanged} />}
      {view === 'security' && <Security />}
    </>
  );
}
