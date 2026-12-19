import { useState } from 'react';
import type { Wallet } from '../api';
import { BudgetScreen } from './Budget';
import { Goals } from './Goals';
import { Import } from './Import';
import { Security } from './Security';

type View = 'menu' | 'budget' | 'goals' | 'import' | 'security';

export function More({ wallets, onChanged }: { wallets: Wallet[]; onChanged: () => void }) {
  const [view, setView] = useState<View>('menu');

  if (view === 'menu') {
    return (
      <>
        <h2>Mais</h2>
        <ul className="list">
          <li>
            <button type="button" className="row" onClick={() => setView('budget')}>
              <span className="grow">
                <span>Orçamento</span>
                <span className="small muted">Limites por categoria e quanto posso gastar hoje</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('goals')}>
              <span className="grow">
                <span>Metas</span>
                <span className="small muted">Quanto guardar por mês para chegar lá</span>
              </span>
              <span aria-hidden="true">›</span>
            </button>
          </li>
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
      {view === 'budget' && <BudgetScreen />}
      {view === 'goals' && <Goals />}
      {view === 'import' && <Import wallets={wallets} onChanged={onChanged} />}
      {view === 'security' && <Security />}
    </>
  );
}
