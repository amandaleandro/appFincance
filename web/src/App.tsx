import { useEffect, useState } from 'react';
import { api, type Category, type Session } from './api';
import { Icon, firstName, greeting } from './components';
import { currentMonth } from './format';
import { useLoad } from './hooks';
import { AddSheet } from './screens/Add';
import { Auth } from './screens/Auth';
import { Charges } from './screens/Charges';
import { Contracts } from './screens/Contracts';
import { Home } from './screens/Home';
import { More } from './screens/More';
import { Students } from './screens/Students';

type Tab = 'home' | 'charges' | 'students' | 'contracts' | 'more';
const TABS: { id: Tab; label: string; icon: 'home' | 'receipt' | 'users' | 'doc' | 'more' }[] = [
  { id: 'home', label: 'Início', icon: 'home' },
  { id: 'charges', label: 'Cobranças', icon: 'receipt' },
  { id: 'students', label: 'Alunos', icon: 'users' },
  { id: 'contracts', label: 'Contratos', icon: 'doc' },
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
  return <Shell session={session} onLogout={() => setSession(null)} />;
}

function Shell({ session, onLogout }: { session: Session; onLogout: () => void }) {
  const [tab, setTab] = useState<Tab>('home');
  const [month, setMonth] = useState(currentMonth());
  const [adding, setAdding] = useState(false);
  const [version, setVersion] = useState(0);
  const categories = useLoad(() => api.get<{ items: Category[] }>('/api/categories'), []);
  const changed = () => setVersion((v) => v + 1);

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
        {tab === 'home' && (
          <Home
            onGo={setTab}
            month={month}
            onMonth={setMonth}
            version={version}
            wallets={session.wallets}
            categories={categories.data?.items ?? []}
            onChanged={changed}
          />
        )}
        {tab === 'charges' && <Charges month={month} onMonth={setMonth} version={version} onChanged={changed} />}
        {tab === 'students' && <Students version={version} onChanged={changed} />}
        {tab === 'contracts' && <Contracts version={version} onChanged={changed} />}
        {tab === 'more' && <More wallets={session.wallets} onChanged={changed} />}
      </main>

      {(tab === 'home' || tab === 'charges') && (
        <button type="button" className="fab" aria-label="Novo lançamento" onClick={() => setAdding(true)}>
          <Icon name="plus" size={26} />
        </button>
      )}

      <nav className="tabbar" aria-label="Seções">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={t.id === tab ? 'active' : ''}
            aria-current={t.id === tab ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <Icon name={t.icon} size={22} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      {adding && (
        <AddSheet
          wallets={session.wallets}
          categories={categories.data?.items ?? []}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            changed();
          }}
        />
      )}
    </div>
  );
}
