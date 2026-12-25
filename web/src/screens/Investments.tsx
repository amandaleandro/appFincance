import { useState } from 'react';
import { api, errorMessage, type Investment, type InvestmentsData, type Wallet } from '../api';
import { AccountPicker, ErrorNote, MoneyInput, chosenAccountId } from '../components';
import { dayMonth, formatBRL, parseBRL, todayISO } from '../format';
import { useLoad } from '../hooks';
import { EditInvestment } from './EditPanels';

export function Investments({ wallets }: { wallets: Wallet[] }) {
  const [version, setVersion] = useState(0);
  const data = useLoad(() => api.get<InvestmentsData>('/api/investments'), [version]);
  const [adding, setAdding] = useState(false);
  const reload = () => setVersion((v) => v + 1);
  const items = data.data?.items ?? [];
  const active = items.filter((i) => i.status === 'active');
  const archived = items.filter((i) => i.status === 'archived');

  return (
    <div className="finance-v2">
      <div className="between">
        <h2>Investimentos</h2>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Fechar' : 'Novo'}
        </button>
      </div>
      <p className="small muted">
        Aqui fica o dinheiro que você guardou (poupança, CDB, caixinha…). Registre quando colocar e quando tirar, escolhendo a conta. De vez em quando, informe quanto vale hoje (veja no app do banco) para ver quanto rendeu.
      </p>
      <ErrorNote message={data.error} />

      {adding && (
        <NewInvestment
          onSaved={() => {
            setAdding(false);
            reload();
          }}
        />
      )}

      {data.data && active.length > 0 && (
        <section className="balance-hero stack-tight">
          <span className="small muted">Valor atual dos investimentos</span>
          <strong className="balance-value">{formatBRL(data.data.total.valueCents)}</strong>
          <span className="small muted">Aplicado (líquido): {formatBRL(data.data.total.investedCents)}</span>
          <span className="small">Resultado acumulado: {formatBRL(data.data.total.valueCents - data.data.total.investedCents)}</span>
        </section>
      )}
      {data.data && items.length === 0 && !adding && <p className="muted">Nenhum investimento ainda.</p>}

      <ul className="list finance-grid">
        {active.map((i) => (
          <InvestmentRow key={i.id} inv={i} wallets={wallets} onChanged={reload} />
        ))}
      </ul>
      {archived.length > 0 && (
        <>
          <h3>Arquivados</h3>
          <ul className="list">
            {archived.map((i) => (
              <li key={i.id} className="inactive">
                <div className="row static">
                  <span className="grow">{i.name}</span>
                  <button
                    type="button"
                    className="link"
                    onClick={() => void api.patch(`/api/investments/${i.id}`, { status: 'active' }).then(reload)}
                  >
                    Reativar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

type Mode = 'deposit' | 'withdrawal' | 'value' | null;

function InvestmentRow({ inv, wallets, onChanged }: { inv: Investment; wallets: Wallet[]; onChanged: () => void }) {
  const [walletId, setWalletId] = useState(() => chosenAccountId(wallets));
  const [mode, setMode] = useState<Mode>(null);
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit() {
    const cents = parseBRL(amount);
    // "valor hoje" aceita zero (resgatou tudo); aporte e resgate não
    if (mode !== 'value' && !cents) return setError('Informe o valor.');
    if (mode === 'value' && cents === null && amount.trim() !== '0') return setError('Informe o valor.');
    setBusy(true);
    setError(undefined);
    try {
      if (mode === 'value') await api.patch(`/api/investments/${inv.id}`, { currentCents: cents ?? 0 });
      else await api.post(`/api/investments/${inv.id}/movements`, { kind: mode, amountCents: cents, movedOn: todayISO(), walletId });
      setAmount('');
      setMode(null);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const label = { deposit: 'Quanto aplicou (R$)', withdrawal: 'Quanto resgatou (R$)', value: 'Quanto vale hoje (R$)' };
  return (
    <li className="finance-tile">
      <div className="row static">
        <span className="grow">
          <span>{inv.name}</span>
          <span className="small muted">
            {inv.kind ? `${inv.kind} · ` : ''}aplicado {formatBRL(inv.investedCents)}
          </span>
          {inv.yieldCents === null ? (
            <span className="small muted">Informe o valor de hoje para ver o rendimento</span>
          ) : (
            <span className={`yield-chip ${inv.yieldCents >= 0 ? 'up' : 'down'}`}>
              {inv.yieldCents >= 0 ? '▲ Rendeu' : '▼ Perdeu'} {formatBRL(Math.abs(inv.yieldCents))}
              {inv.currentOn ? ` · em ${dayMonth(inv.currentOn)}` : ''}
            </span>
          )}
        </span>
        <span className="amount">{formatBRL(inv.valueCents)}</span>
      </div>
      <ErrorNote message={error} />
      {mode ? (
        <form
          className="pad stack"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {mode !== 'value' && (
            <AccountPicker accounts={wallets} value={walletId} onChange={setWalletId} label={mode === 'deposit' ? 'Sai de qual conta' : 'Volta para qual conta'} />
          )}
          <label className="field">
            {label[mode]}
            <MoneyInput value={amount} onChange={setAmount} placeholder="0,00" autoFocus />
          </label>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={busy}>
              Salvar
            </button>
            <button type="button" className="link" onClick={() => setMode(null)}>
              Cancelar
            </button>
          </div>
        </form>
      ) : (
        <div className="pad actions">
          <button type="button" className="btn" onClick={() => setMode('deposit')}>
            Apliquei
          </button>
          <button type="button" className="btn" onClick={() => setMode('withdrawal')}>
            Resgatei
          </button>
          <button type="button" className="btn" onClick={() => setMode('value')}>
            Valor hoje
          </button>
          <button type="button" className="link" onClick={() => setEditing((v) => !v)}>
            {editing ? 'Fechar edição' : 'Editar'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => void api.patch(`/api/investments/${inv.id}`, { status: 'archived' }).then(onChanged)}
          >
            Arquivar
          </button>
        </div>
      )}
      {editing && !mode && <EditInvestment inv={inv} onDone={onChanged} />}
    </li>
  );
}

function NewInvestment({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [kind, setKind] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save() {
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/investments', { name: name.trim(), kind: kind.trim() || null });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className="field">
        Nome
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Caixinha Nubank" />
      </label>
      <label className="field">
        Tipo (opcional)
        <input value={kind} onChange={(e) => setKind(e.target.value)} maxLength={40} placeholder="CDB, Tesouro, ações…" />
      </label>
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Cadastrar'}
      </button>
    </form>
  );
}
