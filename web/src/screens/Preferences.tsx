import { useState } from 'react';
import { api, errorMessage, type PlanningScope } from '../api';
import { ErrorNote } from '../components';
import { useLoad } from '../hooks';

const OPTIONS: { value: PlanningScope; title: string; text: string }[] = [
  {
    value: 'all',
    title: 'Tudo junto',
    text: 'Orçamento e metas contam o dinheiro das duas carteiras. Não precisa classificar nada. Bom quando a conta do banco é uma só.',
  },
  {
    value: 'personal',
    title: 'Só o Pessoal',
    text: 'Contam só os lançamentos marcados como Pessoal. Dá um retrato mais fiel de quanto sobra para você, mas exige trocar a carteira de cada lançamento do negócio.',
  },
];

export function Preferences() {
  const [version, setVersion] = useState(0);
  const settings = useLoad(() => api.get<{ planningScope: PlanningScope }>('/api/settings'), [version]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function choose(planningScope: PlanningScope) {
    setBusy(true);
    setError(undefined);
    try {
      await api.patch('/api/settings', { planningScope });
      setVersion((v) => v + 1);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2>Como contar meu dinheiro</h2>
      <p className="muted">O que entra nas contas de orçamento, "posso gastar hoje" e sobra das metas. Dá para mudar a qualquer hora.</p>
      <ErrorNote message={settings.error ?? error} />
      <ul className="list">
        {OPTIONS.map((o) => (
          <li key={o.value}>
            <label className="row">
              <input
                type="radio"
                name="scope"
                checked={settings.data?.planningScope === o.value}
                disabled={busy || !settings.data}
                onChange={() => void choose(o.value)}
              />
              <span className="grow">
                <span>{o.title}</span>
                <span className="small muted">{o.text}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}
