import { useState } from 'react';
import type { Wallet } from '../api';
import { Icon } from '../components';
import { BudgetScreen } from './Budget';
import { Categories } from './Categories';
import { Goals } from './Goals';
import { Import } from './Import';
import { Investments } from './Investments';
import { Preferences } from './Preferences';
import { Savings } from './Savings';
import { Security } from './Security';

type View = 'menu' | 'categories' | 'savings' | 'budget' | 'goals' | 'investments' | 'import' | 'prefs' | 'security';

export function More({ wallets, onChanged }: { wallets: Wallet[]; onChanged: () => void }) {
  const [view, setView] = useState<View>('menu');

  if (view === 'menu') {
    return (
      <>
        <h2>Mais</h2>
        <ul className="list">
          <li>
            <button type="button" className="row" onClick={() => setView('savings')}>
              <span className="menu-icon">
                <Icon name="down" size={20} />
              </span>
              <span className="grow">
                <span>Economizar</span>
                <span className="small muted">Para onde vai o dinheiro e onde dá para cortar</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('categories')}>
              <span className="menu-icon">
                <Icon name="sliders" size={20} />
              </span>
              <span className="grow">
                <span>Categorias</span>
                <span className="small muted">Categorias e subcategorias dos seus gastos</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('budget')}>
              <span className="menu-icon">
                <Icon name="wallet" size={20} />
              </span>
              <span className="grow">
                <span>Orçamento</span>
                <span className="small muted">Limites por categoria e quanto posso gastar hoje</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('goals')}>
              <span className="menu-icon">
                <Icon name="target" size={20} />
              </span>
              <span className="grow">
                <span>Metas</span>
                <span className="small muted">Quanto guardar por mês para chegar lá</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('investments')}>
              <span className="menu-icon">
                <Icon name="trend" size={20} />
              </span>
              <span className="grow">
                <span>Investimentos</span>
                <span className="small muted">Quanto aplicou e quanto rendeu</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('import')}>
              <span className="menu-icon">
                <Icon name="upload" size={20} />
              </span>
              <span className="grow">
                <span>Importar extrato</span>
                <span className="small muted">Nubank ou Mercado Pago (OFX ou CSV), sem duplicar</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('prefs')}>
              <span className="menu-icon">
                <Icon name="sliders" size={20} />
              </span>
              <span className="grow">
                <span>Como contar meu dinheiro</span>
                <span className="small muted">Tudo junto ou só o Pessoal</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('security')}>
              <span className="menu-icon">
                <Icon name="shield" size={20} />
              </span>
              <span className="grow">
                <span>Segurança</span>
                <span className="small muted">Passkeys e aparelhos</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
        </ul>
      </>
    );
  }
  return (
    <>
      <button type="button" className="link" onClick={() => setView('menu')}>
        ‹ Voltar
      </button>
      {view === 'categories' && <Categories onChanged={onChanged} />}
      {view === 'savings' && <Savings />}
      {view === 'budget' && <BudgetScreen />}
      {view === 'goals' && <Goals />}
      {view === 'investments' && <Investments />}
      {view === 'prefs' && <Preferences />}
      {view === 'import' && <Import wallets={wallets} onChanged={onChanged} />}
      {view === 'security' && <Security />}
    </>
  );
}
