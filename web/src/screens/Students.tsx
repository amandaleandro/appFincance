import { useState } from 'react';
import { api, errorMessage, type Student } from '../api';
import { ErrorNote, initial } from '../components';
import { formatBRL, parseBRL } from '../format';
import { useLoad } from '../hooks';

export function Students({ version, onChanged }: { version: number; onChanged: () => void }) {
  const list = useLoad(() => api.get<{ items: Student[] }>('/api/students'), [version]);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();

  async function toggle(s: Student) {
    setError(undefined);
    try {
      await api.patch(`/api/students/${s.id}`, { active: !s.active });
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <>
      <div className="between">
        <h2>Alunos</h2>
        <button type="button" className="btn" onClick={() => setAdding((v) => !v)}>
          {adding ? 'Fechar' : 'Novo aluno'}
        </button>
      </div>
      <ErrorNote message={list.error ?? error} />

      {adding && (
        <NewStudent
          onSaved={() => {
            setAdding(false);
            onChanged();
          }}
        />
      )}

      {list.data && list.data.items.length === 0 && !adding && (
        <p className="muted">Nenhum aluno ainda. Cadastre o primeiro e gere as cobranças do mês.</p>
      )}
      <ul className="list">
        {list.data?.items.map((s) => (
          <li key={s.id} className={s.active ? '' : 'inactive'}>
            <div className="row static">
              <span className="avatar">{initial(s.name)}</span>
              <span className="grow">
                <span>{s.name}</span>
                <span className="small muted">
                  {s.planName} · vence dia {s.billingDay}
                  {s.active ? '' : ' · inativo'}
                </span>
              </span>
              <span className="amount">{formatBRL(s.amountCents)}</span>
            </div>
            <div className="pad">
              <button type="button" className="link tiny" onClick={() => toggle(s)}>
                {s.active ? 'Desativar' : 'Reativar'}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function NewStudent({ onSaved }: { onSaved: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [plan, setPlan] = useState('Mensal');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(5);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function save() {
    const amountCents = parseBRL(amount);
    if (!amountCents) return setError('Informe o valor da mensalidade.');
    setBusy(true);
    setError(undefined);
    try {
      await api.post('/api/students', {
        name: name.trim(),
        phone: phone.trim() || null,
        planName: plan.trim() || 'Mensal',
        amountCents,
        billingDay: day,
      });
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
        <input value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
      </label>
      <label className="field">
        WhatsApp (com DDD)
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" maxLength={30} />
      </label>
      <label className="field">
        Plano
        <input value={plan} onChange={(e) => setPlan(e.target.value)} maxLength={60} />
      </label>
      <div className="grid2">
        <label className="field">
          Valor (R$)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" required />
        </label>
        <label className="field">
          Vence no dia
          <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorNote message={error} />
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? 'Salvando…' : 'Cadastrar aluno'}
      </button>
    </form>
  );
}
