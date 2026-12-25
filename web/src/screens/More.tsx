import { useState } from 'react';
import type { Session, Wallet } from '../api';
import { Icon } from '../components';
import { BudgetScreen } from './Budget';
import { Categories } from './Categories';
import { Duplicates } from './Duplicates';
import { Goals } from './Goals';
import { Import } from './Import';
import { Investments } from './Investments';
import { Accounts } from './Accounts';
import { Notes } from './Notes';
import { Reminders } from './Reminders';
import { Reports } from './Reports';
import { Privacy } from './Privacy';
import { Referrals } from './Referrals';
import { hasReferrals } from '../partners';
import { Savings } from './Savings';
import { Team } from './Team';
import { Telegram } from './Telegram';
import { Admin } from './Admin';
import { getTheme, setTheme, type ThemePref } from '../theme';
import { Security } from './Security';

type View = 'menu' | 'categories' | 'savings' | 'budget' | 'goals' | 'investments' | 'import' | 'security' | 'privacy' | 'reports' | 'notes' | 'duplicates' | 'accounts' | 'reminders' | 'telegram' | 'referrals' | 'admin' | 'team';

export function More({ wallets, version, onChanged, session, onSession }: { wallets: Wallet[]; version: number; onChanged: () => void; session: Session; onSession: (s: Session) => void }) {
  const [view, setView] = useState<View>('menu');
  const isOwner = session.role === 'owner';
  const canEdit = session.role !== 'viewer';

  if (view === 'menu') {
    return (
      <div className="more-v2">
        <div className="dashboard-heading"><div><h1>Mais opções</h1><p className="muted">Organize suas finanças e personalize sua conta.</p></div></div>
        <div className="more-groups">
        <h3 className="menu-group">Contas e lançamentos</h3>
        <ul className="list">
          {canEdit && (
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
          )}
          {canEdit && (
            <li>
              <button type="button" className="row" onClick={() => setView('notes')}>
                <span className="menu-icon">
                  <Icon name="doc" size={20} />
                </span>
                <span className="grow">
                  <span>Colar do Notas</span>
                  <span className="small muted">Copie o texto da nota e o app lança para você</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
          <li>
            <button type="button" className="row" onClick={() => setView('accounts')}>
              <span className="menu-icon">
                <Icon name="wallet" size={20} />
              </span>
              <span className="grow">
                <span>Contas</span>
                <span className="small muted">Nubank, Mercado Pago… cada uma com o seu saldo</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          {canEdit && (
            <li>
              <button type="button" className="row" onClick={() => setView('duplicates')}>
                <span className="menu-icon">
                  <Icon name="copy" size={20} />
                </span>
                <span className="grow">
                  <span>Lançamentos repetidos</span>
                  <span className="small muted">Acha o que foi lançado à mão e também veio no extrato</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
        </ul>
        <h3 className="menu-group">Planejar</h3>
        <ul className="list">
          <li>
            <button type="button" className="row" onClick={() => setView('budget')}>
              <span className="menu-icon">
                <Icon name="sliders" size={20} />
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
        </ul>
        <h3 className="menu-group">Ver e organizar</h3>
        <ul className="list">
          <li>
            <button type="button" className="row" onClick={() => setView('reports')}>
              <span className="menu-icon">
                <Icon name="chart" size={20} />
              </span>
              <span className="grow">
                <span>Relatórios</span>
                <span className="small muted">Mês, ano ou período, com gráficos, PDF e planilha</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          {canEdit && (
            <li>
              <button type="button" className="row" onClick={() => setView('categories')}>
                <span className="menu-icon">
                  <Icon name="tag" size={20} />
                </span>
                <span className="grow">
                  <span>Categorias</span>
                  <span className="small muted">Categorias e subcategorias dos seus gastos</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
        </ul>
        <h3 className="menu-group">Configurações e segurança</h3>
        <div className="more-settings">
        <Appearance />
        <ul className="list">
          {isOwner && (
            <li>
              <button type="button" className="row" onClick={() => setView('reminders')}>
                <span className="menu-icon">
                  <Icon name="bell" size={20} />
                </span>
                <span className="grow">
                  <span>Lembretes e calendário</span>
                  <span className="small muted">Avisos de vencimento e o calendário do iPhone</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
          {isOwner && (
            <li>
              <button type="button" className="row" onClick={() => setView('telegram')}>
                <span className="menu-icon">
                  <Icon name="upload" size={20} />
                </span>
                <span className="grow">
                  <span>Telegram</span>
                  <span className="small muted">Anote gastos e ganhos por mensagem</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
          {isOwner && (
            <li>
              <button type="button" className="row" onClick={() => setView('team')}>
                <span className="menu-icon">
                  <Icon name="users" size={20} />
                </span>
                <span className="grow">
                  <span>Equipe</span>
                  <span className="small muted">Outras pessoas vendo e lançando nas mesmas contas</span>
                </span>
                <Icon name="chevron" size={18} />
              </button>
            </li>
          )}
          <li>
            <button type="button" className="row" onClick={() => setView('security')}>
              <span className="menu-icon">
                <Icon name="shield" size={20} />
              </span>
              <span className="grow">
                <span>Segurança</span>
                <span className="small muted">Seu nome, senha, Face ID e códigos de emergência</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
          <li>
            <button type="button" className="row" onClick={() => setView('privacy')}>
              <span className="menu-icon">
                <Icon name="download" size={20} />
              </span>
              <span className="grow">
                <span>Meus dados</span>
                <span className="small muted">{isOwner ? 'Baixar tudo ou apagar a conta' : 'Baixar a planilha ou apagar seu login'}</span>
              </span>
              <Icon name="chevron" size={18} />
            </button>
          </li>
        </ul>
        </div>
        {session.isAdmin && (
          <>
            <h3 className="menu-group">Administração</h3>
            <ul className="list">
              <li>
                <button type="button" className="row" onClick={() => setView('admin')}>
                  <span className="menu-icon">
                    <Icon name="shield" size={20} />
                  </span>
                  <span className="grow">
                    <span>Painel do administrador</span>
                    <span className="small muted">Contas, bloqueio e recuperação. Sem ver valores de ninguém.</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
            </ul>
          </>
        )}
        {hasReferrals && (
          <>
            <h3 className="menu-group">Apoie e indique</h3>
            <ul className="list">
              <li>
                <button type="button" className="row" onClick={() => setView('referrals')}>
                  <span className="menu-icon">
                    <Icon name="heart" size={20} />
                  </span>
                  <span className="grow">
                    <span>Indicações e apoio</span>
                    <span className="small muted">Serviços para autônomos e como apoiar o app</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
            </ul>
          </>
        )}
        </div>
      </div>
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
      {view === 'investments' && <Investments wallets={wallets} />}
      {view === 'import' && <Import wallets={wallets} onChanged={onChanged} />}
      {view === 'security' && <Security session={session} onSession={onSession} />}
      {view === 'privacy' && <Privacy isOwner={isOwner} />}
      {view === 'reports' && <Reports />}
      {view === 'duplicates' && <Duplicates onChanged={onChanged} />}
      {view === 'notes' && <Notes wallets={wallets} onChanged={onChanged} />}
      {view === 'team' && isOwner && <Team />}
      {view === 'reminders' && isOwner && <Reminders />}
      {view === 'telegram' && isOwner && <Telegram />}
      {view === 'admin' && session.isAdmin && <Admin />}
      {view === 'referrals' && <Referrals />}
      {view === 'accounts' && <Accounts version={version} onChanged={onChanged} />}
    </>
  );
}

function Appearance() {
  const [pref, setPref] = useState<ThemePref>(getTheme());
  const options: [ThemePref, string][] = [
    ['auto', 'Automático'],
    ['light', 'Claro'],
    ['dark', 'Noturno'],
  ];
  return (
    <section className="card theme-card">
      <strong>Aparência</strong>
      <div className="seg" role="radiogroup" aria-label="Aparência">
        {options.map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={pref === value}
            className={pref === value ? 'on' : ''}
            onClick={() => {
              setTheme(value);
              setPref(value);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="small muted">Automático segue o modo do seu iPhone.</p>
    </section>
  );
}
