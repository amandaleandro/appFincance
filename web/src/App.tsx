import { useEffect, useState } from 'react';
import { api, type Category, type Session } from './api';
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
const TABS: { id: Tab; label: string }[] = [
  { id: 'home', label: 'Início' },
  { id: 'charges', label: 'Cobranças' },
  { id: 'students', label: 'Alunos' },
  { id: 'contracts', label: 'Contratos' },
  { id: 'more', label: 'Mais' },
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

  const firstName = session.user.displayName.split(' ')[0];

  return (
    <div className="app">
      <header className="topbar">
        <span>Olá, {firstName}</span>
        <button type="button" className="link" onClick={logout}>
          Sair
        </button>
      </header>

      <main className="screen">
        {tab === 'home' && (
          <Home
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

      <button type="button" className="fab" aria-label="Novo lançamento" onClick={() => setAdding(true)}>
        +
      </button>

      <nav className="tabbar" aria-label="Seções">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            className={t.id === tab ? 'active' : ''}
            aria-current={t.id === tab ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            {t.label}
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
