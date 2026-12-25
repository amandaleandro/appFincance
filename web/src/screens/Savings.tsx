import { useState } from 'react';
import { api, type Savings as SavingsData } from '../api';
import { barClass, ErrorNote, MonthNav } from '../components';
import { currentMonth, dayMonth, formatBRL } from '../format';
import { useLoad } from '../hooks';

const CUTS = [10, 20, 30] as const;

export function Savings() {
  const [month, setMonth] = useState(currentMonth());
  const [cut, setCut] = useState<(typeof CUTS)[number]>(10);
  const [open, setOpen] = useState<string | null>(null);
  const data = useLoad(() => api.get<SavingsData>(`/api/savings?month=${month}`), [month]);
  const d = data.data;

  const top = (d?.categories ?? []).slice(0, 3);
  const monthly = top.reduce((n, c) => n + Math.round((c.spentCents * cut) / 100), 0);
  const above = (d?.categories ?? []).filter((c) => c.overAvgPct !== null && c.overAvgPct >= 20 && c.avgCents !== null);

  return (
    <>
      <h2>Economizar</h2>
      <p className="small muted">Mostra onde o dinheiro foi e quanto sobraria se você cortasse um pouco. As contas são sobre o que você lançou.</p>
      <MonthNav month={month} onChange={setMonth} />
      <ErrorNote message={data.error} />

      {d && d.spentCents === 0 && (
        <div className="empty">
          <p>Sem gastos neste mês.</p>
          <p className="small muted">Lance suas saídas, ou importe o extrato, para ver onde dá para economizar.</p>
        </div>
      )}

      {d && d.spentCents > 0 && (
        <>
          <section className="hero calm">
            <div className="hero-label">Gasto no mês</div>
            <div className="hero-value">{formatBRL(d.spentCents)}</div>
            {top.length > 0 && (
              <div className="hero-sub">
                {top[0]!.name} é o maior: {top[0]!.sharePct}% do total.
              </div>
            )}
          </section>

          {d.uncategorizedCents > 0 && (
            <p className="note">
              {formatBRL(d.uncategorizedCents)} ({Math.round((d.uncategorizedCents / d.spentCents) * 100)}%) ainda estão sem categoria e não entram na análise. No Início, toque no lançamento e escolha a categoria.
            </p>
          )}

          <h3>Para onde foi</h3>
          <p className="small muted">Toque numa categoria para ver as subcategorias.</p>
          <ul className="list">
            {d.categories.map((c) => (
              <li key={c.categoryId} className="stack-tight">
                <button
                  type="button"
                  className="row stack-tight"
                  disabled={c.children.length <= 1 && c.children[0]?.name === 'Sem subcategoria'}
                  onClick={() => setOpen(open === c.categoryId ? null : c.categoryId)}
                >
                  <span className="between">
                    <span>{c.name}</span>
                    <strong className="amount">{formatBRL(c.spentCents)}</strong>
                  </span>
                  <span className={`progress ${barClass(c.sharePct, 100)}`} role="presentation">
                    <span />
                  </span>
                  <span className="small muted">
                    {c.sharePct}% do total
                    {c.avgCents !== null && c.avgCents > 0 ? ` · média ${formatBRL(c.avgCents)}` : ''}
                    {c.overAvgPct !== null && c.overAvgPct >= 20 ? ` · ${c.overAvgPct}% acima da média` : ''}
                  </span>
                </button>
                {open === c.categoryId && (
                  <ul className="plain pad">
                    {c.children.map((k) => (
                      <li key={k.categoryId} className="between small">
                        <span>{k.name}</span>
                        <span>{formatBRL(k.spentCents)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>

          {top.length > 0 && (
            <>
              <h3>Se você cortar um pouco</h3>
              <div className="seg" role="group" aria-label="Quanto cortar">
                {CUTS.map((c) => (
                  <button key={c} type="button" className={cut === c ? 'active' : ''} onClick={() => setCut(c)}>
                    {c}%
                  </button>
                ))}
              </div>
              <section className="card">
                <p>
                  Cortando <strong>{cut}%</strong> das 3 maiores categorias, sobram <strong>{formatBRL(monthly)}</strong> por mês, ou <strong>{formatBRL(monthly * 12)}</strong> em um ano.
                </p>
                <ul className="plain">
                  {top.map((c) => (
                    <li key={c.categoryId} className="between small">
                      <span>{c.name}</span>
                      <span>{formatBRL(Math.round((c.spentCents * cut) / 100))} por mês</span>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}

          {above.length > 0 && (
            <>
              <h3>Subiu em relação ao normal</h3>
              <ul className="plain">
                {above.map((c) => (
                  <li key={c.categoryId} className="small">
                    {c.name}: {formatBRL(c.spentCents)} contra uma média de {formatBRL(c.avgCents ?? 0)}. Voltar à média economiza {formatBRL(c.spentCents - (c.avgCents ?? 0))} neste mês.
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}

      {d && d.commitments.length > 0 && (
        <>
          <h3>Já agendado para pagar</h3>
          <p className="small muted">O que ainda vai sair. Se der para encerrar ou renegociar algum, abra em Vencimentos e use Cancelar.</p>
          <ul className="list">
            {d.commitments.map((c) => (
              <li key={c.contractId} className="row static">
                <span className="grow">
                  <span>{c.name}</span>
                  <span className="small muted">
                    {c.remaining === 1 ? 'falta 1 vez' : `faltam ${c.remaining} vezes`} · próxima {dayMonth(c.nextDueOn)}
                  </span>
                </span>
                <span className="amount amount-stack">
                  {formatBRL(c.nextCents)}
                  <span className="small muted">total {formatBRL(c.totalCents)}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
