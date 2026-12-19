import { useState } from 'react';
import { api, errorMessage, type Charge, type ChargeStatus } from '../api';
import { ErrorNote, MonthNav, initial } from '../components';
import { dayMonth, formatBRL, whatsappLink } from '../format';
import { useLoad } from '../hooks';

const LABEL: Record<ChargeStatus, string> = {
  pending: 'A vencer',
  overdue: 'Atrasada',
  paid: 'Paga',
  canceled: 'Cancelada',
};

function reminder(c: Charge): string {
  const first = c.studentName.split(' ')[0];
  const value = formatBRL(c.amountCents);
  return c.status === 'overdue'
    ? `Oi, ${first}! A mensalidade de ${value} venceu em ${dayMonth(c.dueOn)}. Consegue me confirmar o pagamento?`
    : `Oi, ${first}! Passando para lembrar da mensalidade de ${value}, com vencimento em ${dayMonth(c.dueOn)}. Qualquer dúvida é só chamar!`;
}

interface Props {
  month: string;
  onMonth: (m: string) => void;
  version: number;
  onChanged: () => void;
}

export function Charges({ month, onMonth, version, onChanged }: Props) {
  const list = useLoad(() => api.get<{ items: Charge[] }>(`/api/charges?month=${month}`), [month, version]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string>();
  const [info, setInfo] = useState<string>();

  async function act(id: string, action: () => Promise<unknown>) {
    setBusyId(id);
    setError(undefined);
    setInfo(undefined);
    try {
      await action();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function generate() {
    await act('generate', async () => {
      const { created } = await api.post<{ created: number }>('/api/charges/generate', { month });
      setInfo(created === 0 ? 'Todas as cobranças deste mês já existiam.' : `${created} cobrança(s) criada(s).`);
    });
  }

  const items = list.data?.items ?? [];
  const open = items.filter((c) => c.status === 'pending' || c.status === 'overdue');
  const openTotal = open.reduce((sum, c) => sum + c.amountCents, 0);

  return (
    <>
      <MonthNav month={month} onChange={onMonth} />
      <div className="between">
        <span className="muted">{open.length > 0 ? `Em aberto: ${formatBRL(openTotal)}` : 'Nada em aberto'}</span>
        <button type="button" className="btn" disabled={busyId === 'generate'} onClick={generate}>
          Gerar do mês
        </button>
      </div>
      <ErrorNote message={list.error ?? error} />
      {info && <p className="note">{info}</p>}

      {list.data && items.length === 0 && <p className="muted">Sem cobranças neste mês. Use "Gerar do mês" para criar a partir dos alunos ativos.</p>}
      <ul className="list">
        {items.map((c) => {
          const link = c.status === 'pending' || c.status === 'overdue' ? whatsappLink(c.studentPhone, reminder(c)) : null;
          const settled = c.status === 'paid' || c.status === 'canceled';
          return (
            <li key={c.id}>
              <div className="row static">
                <span className={`avatar ${c.status}`}>{initial(c.studentName)}</span>
                <span className="grow">
                  <span>{c.studentName}</span>
                  <span className="small muted">
                    vence {dayMonth(c.dueOn)} · <span className={`chip ${c.status}`}>{LABEL[c.status]}</span>
                  </span>
                </span>
                <span className="amount">{formatBRL(c.amountCents)}</span>
              </div>
              {!settled && (
                <div className="pad actions">
                  <button type="button" className="btn primary" disabled={busyId === c.id} onClick={() => act(c.id, () => api.post(`/api/charges/${c.id}/pay`, {}))}>
                    Recebi
                  </button>
                  {link && (
                    <a className="btn" href={link} target="_blank" rel="noopener noreferrer">
                      WhatsApp
                    </a>
                  )}
                  <button type="button" className="link" disabled={busyId === c.id} onClick={() => act(c.id, () => api.post(`/api/charges/${c.id}/cancel`, {}))}>
                    Cancelar
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
