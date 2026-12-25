import { useState } from 'react';
import { api, errorMessage, type AccountsData, type TransferRow } from '../api';
import { ErrorNote, Icon, MoneyInput } from '../components';
import { dayMonth, formatBRL, parseBRL, todayISO } from '../format';
import { useLoad } from '../hooks';

export function Accounts({ version, onChanged }: { version: number; onChanged: () => void }) {
  const acc = useLoad(() => api.get<AccountsData>('/api/accounts'), [version]);
  const trs = useLoad(() => api.get<{ items: TransferRow[] }>('/api/transfers'), [version]);
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const [kind, setKind] = useState<'bank' | 'card' | 'benefit'>('bank');
  const isCard = kind === 'card';
  const [closing, setClosing] = useState('10');
  const [due, setDue] = useState('17');
  const [payFor, setPayFor] = useState<string>();
  const [payFrom, setPayFrom] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [rename, setRename] = useState<{ id: string; name: string }>();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const items = acc.data?.items ?? [];
  const nameOf = (id: string) => items.find((a) => a.id === id)?.name ?? 'Conta apagada';

  async function run(action: () => Promise<unknown>, done?: () => void) {
    setBusy(true);
    setError(undefined);
    try {
      await action();
      done?.();
      acc.reload();
      trs.reload();
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="finance-v2">
      <h2>Contas e cartões</h2>
      <p className="muted">Aqui ficam seus bancos, carteira e cartões, cada um com o seu saldo. Ao lançar ou importar um extrato você escolhe a conta.</p>
      <ErrorNote message={error ?? acc.error ?? trs.error} />

      {acc.data && <div className="finance-summary"><div className="dashboard-panel"><span className="muted small">Saldo em contas (sem vales)</span><strong>{formatBRL(items.filter(a => !a.card && !a.benefit).reduce((n,a) => n + a.balanceCents, 0))}</strong></div><div className="dashboard-panel"><span className="muted small">Total a pagar nos cartões</span><strong>{formatBRL(items.reduce((n,a) => n + (a.card?.owedCents ?? 0), 0))}</strong></div></div>}
      <ul className="list finance-grid">
        {items.map((a) => (
          <li key={a.id} className={a.card ? "finance-tile credit-tile" : "finance-tile"}>
            {rename?.id === a.id ? (
              <form
                className="row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(() => api.patch(`/api/accounts/${a.id}`, { name: rename.name }), () => setRename(undefined));
                }}
              >
                <input className="grow" value={rename.name} maxLength={40} onChange={(e) => setRename({ id: a.id, name: e.target.value })} aria-label="Nome da conta" />
                <button type="submit" className="btn primary" disabled={busy}>
                  Salvar
                </button>
              </form>
            ) : (
              <>
                <div className="acct">
                  <span className={`acct-icon ${a.card ? 'card' : a.benefit ? 'benefit' : 'bank'}`} aria-hidden="true">
                    <Icon name={a.card ? 'card' : a.benefit ? 'meal' : 'wallet'} size={22} />
                  </span>
                  <span className="grow">
                    <strong className="acct-name">{a.name}</strong>
                    <span className="small muted">
                      {a.card
                        ? `Cartão · fecha dia ${a.card.closingDay}, vence dia ${a.card.dueDay}`
                        : a.benefit
                          ? `Vale · gastou ${formatBRL(a.benefit.spentCents)} no mês`
                          : a.isDefault
                            ? 'Conta principal'
                            : 'Conta'}
                    </span>
                  </span>
                  <span className="acct-balance">
                    {a.card ? (
                      <strong className={a.card.owedCents > 0 ? 'danger' : ''}>{formatBRL(a.card.owedCents)}</strong>
                    ) : (
                      <strong className={a.balanceCents < 0 ? 'danger' : ''}>{formatBRL(a.balanceCents)}</strong>
                    )}
                    <span className="small muted">{a.card ? 'a pagar' : 'saldo'}</span>
                  </span>
                </div>
                <div className="acct-actions">
                  <button type="button" className="link" onClick={() => setRename({ id: a.id, name: a.name })}>
                    Renomear
                  </button>
                  {a.canDelete && (
                    <button
                      type="button"
                      className="link danger"
                      onClick={() => window.confirm(`Apagar a conta “${a.name}”?`) && void run(() => api.del(`/api/accounts/${a.id}`))}
                    >
                      Apagar
                    </button>
                  )}
                </div>
              </>
            )}
            {a.card && rename?.id !== a.id && (
              <div className="pad stack-tight">
                <div className="invoice">
                  <div>
                    <span className="small muted">Fatura fechada</span>
                    <strong>{formatBRL(a.card.closedCents)}</strong>
                    <span className="small muted">vence {dayMonth(a.card.closedDueOn)}</span>
                  </div>
                  <div>
                    <span className="small muted">Em aberto</span>
                    <strong>{formatBRL(a.card.openCents)}</strong>
                    <span className="small muted">fecha {dayMonth(a.card.closesOn)}</span>
                  </div>
                </div>
                {payFor === a.id ? (
                  <form
                    className="stack-tight"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cents = parseBRL(payAmount);
                      const fromId = payFrom || items.find((x) => !x.card)?.id;
                      if (!cents || !fromId) return setError('Informe o valor e de qual conta sai.');
                      void run(() => api.post('/api/transfers', { fromId, toId: a.id, amountCents: cents, occurredOn: todayISO(), note: 'Pagamento de fatura' }), () => {
                        setPayFor(undefined);
                        setPayAmount('');
                      });
                    }}
                  >
                    <label className="field">
                      Sai de qual conta
                      <select value={payFrom || items.find((x) => !x.card)?.id} onChange={(e) => setPayFrom(e.target.value)}>
                        {items
                          .filter((x) => !x.card)
                          .map((x) => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="field">
                      Valor pago
                      <MoneyInput value={payAmount} onChange={setPayAmount} />
                    </label>
                    <button type="submit" className="btn primary wide" disabled={busy}>
                      Registrar pagamento
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className="link"
                    onClick={() => {
                      setPayFor(a.id);
                      const v = a.card!.closedCents > 0 ? a.card!.closedCents : a.card!.owedCents;
                      setPayAmount((v / 100).toFixed(2).replace('.', ','));
                    }}
                  >
                    Pagar fatura
                  </button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>

      <section className="dashboard-panel">
      <h3>Nova conta</h3>
      <form
        className="stack-tight"
        onSubmit={(e) => {
          e.preventDefault();
          const cents = start ? parseBRL(start) ?? 0 : 0;
          const card = isCard ? { closingDay: Number(closing), dueDay: Number(due) } : undefined;
          if (card && (!(card.closingDay >= 1 && card.closingDay <= 28) || !(card.dueDay >= 1 && card.dueDay <= 28))) return setError('Use dias de 1 a 28.');
          void run(() => api.post('/api/accounts', { name, balanceCents: cents, card, benefit: kind === 'benefit' }), () => {
            setName('');
            setStart('');
            setKind('bank');
          });
        }}
      >
        <label className="field">
          Nome
          <input value={name} maxLength={40} placeholder="Ex.: Mercado Pago" onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          Tipo
          <select value={kind} onChange={(e) => setKind(e.target.value as 'bank' | 'card' | 'benefit')}>
            <option value="bank">Conta (banco, carteira, dinheiro)</option>
            <option value="card">Cartão de crédito</option>
            <option value="benefit">Vale alimentação / refeição</option>
          </select>
        </label>
        {kind === 'benefit' && <p className="small muted">O saldo do vale fica separado do dinheiro em conta. Lance o crédito do mês como entrada nessa conta e os gastos escolhendo ela.</p>}
        {isCard ? (
          <>
            <label className="field">
              Dia em que a fatura fecha (olhe no app do cartão)
              <input type="number" inputMode="numeric" min={1} max={28} value={closing} onChange={(e) => setClosing(e.target.value)} />
            </label>
            <label className="field">
              Dia em que a fatura vence
              <input type="number" inputMode="numeric" min={1} max={28} value={due} onChange={(e) => setDue(e.target.value)} />
            </label>
            <p className="small muted">As compras entram como gasto no dia da compra. Pagar a fatura é uma transferência e não conta como gasto de novo.</p>
          </>
        ) : (
          <label className="field">
            Quanto tem nela hoje (opcional)
            <MoneyInput value={start} onChange={setStart} />
          </label>
        )}
        <button type="submit" className="btn primary wide" disabled={busy || !name.trim()}>
          Criar conta
        </button>
      </form>

      </section>
      {items.length > 1 && (
        <section className="dashboard-panel">
          <h3>Transferir entre contas</h3>
          <p className="small muted">Use quando você passa dinheiro de uma conta sua para outra (por exemplo, para pagar a fatura). Não conta como gasto nem como ganho.</p>
          <form
            className="stack-tight"
            onSubmit={(e) => {
              e.preventDefault();
              const cents = parseBRL(amount);
              if (!cents || cents <= 0) return setError('Informe um valor maior que zero.');
              if ((from || items[0]!.id) === (to || items[1]!.id)) return setError('Escolha contas diferentes.');
              void run(
                () => api.post('/api/transfers', { fromId: from || items[0]!.id, toId: to || items[1]!.id, amountCents: cents, occurredOn: todayISO(), note: note || undefined }),
                () => {
                  setAmount('');
                  setNote('');
                },
              );
            }}
          >
            <label className="field">
              De
              <select value={from || items[0]!.id} onChange={(e) => setFrom(e.target.value)}>
                {items.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Para
              <select value={to || items[1]!.id} onChange={(e) => setTo(e.target.value)}>
                {items.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Valor
              <MoneyInput value={amount} onChange={setAmount} />
            </label>
            <label className="field">
              Observação (opcional)
              <input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} />
            </label>
            <button type="submit" className="btn primary wide" disabled={busy}>
              Transferir
            </button>
          </form>
        </section>
      )}

      {(trs.data?.items.length ?? 0) > 0 && (
        <>
          <h3>Últimas transferências</h3>
          <ul className="list">
            {trs.data!.items.map((t) => (
              <li key={t.id} className="row">
                <span className="grow">
                  <span>
                    {nameOf(t.fromId)} → {nameOf(t.toId)}
                  </span>
                  <span className="small muted">
                    {dayMonth(t.occurredOn)}
                    {t.note ? ` · ${t.note}` : ''}
                  </span>
                </span>
                <span>{formatBRL(t.amountCents)}</span>
                <button type="button" className="link danger" onClick={() => void run(() => api.del(`/api/transfers/${t.id}`))}>
                  Desfazer
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
