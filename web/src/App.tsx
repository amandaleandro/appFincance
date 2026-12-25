import { Fragment, useEffect, useState, useSyncExternalStore } from 'react';
import { api, type AccountsData, type Category, type Session, type Wallet } from './api';
import { appName, isBusiness } from './brand';
import { Icon, firstName, greeting } from './components';
import { currentMonth, parseBRL, subscribeHidden, valuesHidden } from './format';
import { useLoad } from './hooks';
import { AddSheet } from './screens/Add';
import { Auth } from './screens/Auth';
import { Dashboard } from './screens/Dashboard';
import { Home } from './screens/Home';
import { Installments } from './screens/Installments';
import { More } from './screens/More';
import { shouldWelcome, Welcome } from './screens/Welcome';

type Tab = 'dash' | 'home' | 'installments' | 'more';
const TABS: { id: Tab; label: string; icon: 'home' | 'receipt' | 'users' | 'doc' | 'more' }[] = [
  { id: 'dash', label: 'Painel', icon: 'home' },
  { id: 'home', label: 'Lançamentos', icon: 'doc' },
  { id: 'installments', label: 'Vencimentos', icon: 'receipt' },
  { id: 'more', label: 'Mais', icon: 'more' },
];

export default function App() {
  // undefined = verificando sessão; null = sem sessão
  const [session, setSession] = useState<Session | null | undefined>(undefined);

  useEffect(() => {
    api
      .get<Session>('/api/me')
      .then(setSession)
      .catch(() => setSession(null));
    const expired = () => setSession(null);
    window.addEventListener('session-expired', expired);
    return () => window.removeEventListener('session-expired', expired);
  }, []);

  if (session === undefined) return <div className="center muted">Carregando…</div>;
  if (session === null) return <Auth onDone={setSession} />;
  return <Shell session={session} onSession={setSession} onLogout={() => setSession(null)} />;
}

/** Atalho do iPhone / link: ?novo=gasto|ganho&valor=25,90&desc=Padaria abre o lançamento já preenchido. */
function readQuickAdd(): { kind: 'income' | 'expense'; amount: string; description: string } | undefined {
  try {
    const q = new URLSearchParams(window.location.search);
    const novo = q.get('novo');
    if (novo !== 'gasto' && novo !== 'ganho') return undefined;
    const cents = parseBRL(q.get('valor') ?? '');
    window.history.replaceState(null, '', window.location.pathname);
    return {
      kind: novo === 'ganho' ? 'income' : 'expense',
      amount: cents ? (cents / 100).toFixed(2).replace('.', ',') : '',
      description: (q.get('desc') ?? '').slice(0, 120),
    };
  } catch {
    return undefined;
  }
}

function Shell({ session, onSession, onLogout }: { session: Session; onSession: (s: Session) => void; onLogout: () => void }) {
  useSyncExternalStore(subscribeHidden, valuesHidden); // refaz a tela ao esconder/mostrar valores
  const readOnly = session.role === 'viewer';
  const [tab, setTab] = useState<Tab>('dash');
  const [month, setMonth] = useState(currentMonth());
  const [quick, setQuick] = useState(readQuickAdd);
  const [adding, setAdding] = useState(Boolean(quick) && !readOnly);
  const [welcome, setWelcome] = useState(shouldWelcome);
  const [version, setVersion] = useState(0);
  const accounts = useLoad(() => api.get<AccountsData>('/api/accounts'), [version]);
  const accountList: Wallet[] = accounts.data ? accounts.data.items.map((a) => ({ id: a.id, name: a.name, kind: 'personal' as const })) : session.wallets;
  const categories = useLoad(() => api.get<{ items: Category[] }>('/api/categories'), []);
  const changed = () => setVersion((v) => v + 1);
  const [cleaned, setCleaned] = useState(0);

  // Ao abrir, o app junta sozinho o que foi lançado à mão e também veio no extrato.
  useEffect(() => {
    if (readOnly) return;
    let alive = true;
    api
      .post<{ removed: number }>('/api/duplicates/auto', {})
      .then((r) => {
        if (alive && r.removed > 0) {
          setCleaned(r.removed);
          setVersion((v) => v + 1);
        }
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [readOnly]);

  async function logout() {
    await api.post('/api/auth/logout').catch(() => undefined);
    onLogout();
  }

  const name = firstName(session.user.displayName);

  return (
    <div className="app">
      <header className="topbar">
        <span className="hello">
          <span className="muted small">{greeting()}</span>
          <strong>{name}</strong>
        </span>
        <button type="button" className="link" onClick={logout}>
          Sair
        </button>
      </header>

      <main className="screen">
        {readOnly && <p className="note">Seu acesso é só para ver. Nada que você tocar aqui altera as contas.</p>}
        {cleaned > 0 && (
          <p className="note" role="status">
            Arrumei {cleaned} lançamento(s) repetido(s): ficou o do extrato do banco.{' '}
            <button type="button" className="link" onClick={() => setCleaned(0)}>
              Ok
            </button>
          </p>
        )}
        {tab === 'dash' && <Dashboard version={version} onGo={setTab} />}
        {tab === 'home' && (
          <Home
            onGo={setTab}
            month={month}
            onMonth={setMonth}
            version={version}
            wallets={accountList}
            categories={categories.data?.items ?? []}
            onChanged={changed}
          />
        )}
        {tab === 'installments' && <Installments version={version} onChanged={changed} />}
        {tab === 'more' && <More wallets={accountList} version={version} onChanged={changed} session={session} onSession={onSession} />}
      </main>

      <nav className={readOnly ? 'tabbar no-add' : 'tabbar'} aria-label="Seções">
        <span className="app-brand">{appName()}</span>
        {TABS.map((t, i) => (
          <Fragment key={t.id}>
            {i === 2 && !readOnly && (
              <button type="button" className="tab-add" aria-label="Novo lançamento" onClick={() => setAdding(true)}>
                <Icon name="plus" size={26} />
              </button>
            )}
          <button
            type="button"
            className={t.id === tab ? 'active' : ''}
            aria-current={t.id === tab ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
          </button>
          </Fragment>
        ))}
      </nav>

      {welcome && <Welcome name={name} business={isBusiness()} readOnly={readOnly} onClose={() => setWelcome(false)} />}

      {adding && (
        <AddSheet
          initial={quick}
          wallets={accountList}
          categories={categories.data?.items ?? []}
          onClose={() => {
            setAdding(false);
            setQuick(undefined);
          }}
          onSaved={() => {
            setAdding(false);
            setQuick(undefined);
            changed();
          }}
        />
      )}
    </div>
  );
}
