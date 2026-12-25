import { useState } from 'react';
import { api, type Report, type ReportCategory } from '../api';
import { Bars, Donut, swatch } from '../charts';
import { ErrorNote, MonthNav } from '../components';
import { currentMonth, dayMonth, formatBRL, lastDayOf, shortMonth } from '../format';
import { useLoad } from '../hooks';

type Mode = 'month' | 'year' | 'custom';

const delta = (now: number, before: number) => {
  if (before === 0) return now === 0 ? null : 'novo';
  const pct = Math.round(((now - before) / before) * 100);
  return `${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%`;
};

export function Reports() {
  const [mode, setMode] = useState<Mode>('month');
  const [month, setMonth] = useState(currentMonth());
  const [year, setYear] = useState(new Date().getFullYear());
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`);
  const [to, setTo] = useState(lastDayOf(currentMonth()));
  const [open, setOpen] = useState<string | null>(null);

  const range =
    mode === 'month'
      ? { from: `${month}-01`, to: lastDayOf(month) }
      : mode === 'year'
        ? { from: `${year}-01-01`, to: `${year}-12-31` }
        : { from, to };
  const valid = Boolean(range.from && range.to && range.from <= range.to);
  const data = useLoad(
    () => (valid ? api.get<Report>(`/api/reports?from=${range.from}&to=${range.to}`) : Promise.resolve(undefined)),
    [range.from, range.to],
  );
  const r = data.data;
  const title = mode === 'month' ? 'Relatório do mês' : mode === 'year' ? `Relatório de ${year}` : 'Relatório do período';

  const slices = (r?.expenseByCategory ?? []).slice(0, 7).map((c) => ({ label: c.name, value: c.cents }));
  const rest = (r?.expenseByCategory ?? []).slice(7).reduce((a, c) => a + c.cents, 0);
  if (rest > 0) slices.push({ label: 'Outras', value: rest });

  const cat = (c: ReportCategory, i: number) => (
    <li key={c.name} className="pad stack-tight">
      <button type="button" className="row" onClick={() => setOpen(open === c.name ? null : c.name)} disabled={c.children.length === 0}>
        <span className={`dot ${swatch(i)}`} />
        <span className="grow">{c.name}</span>
        <span className="small muted">{c.sharePct}%</span>
        <span className="amount">{formatBRL(c.cents)}</span>
      </button>
      {open === c.name &&
        c.children.map((k) => (
          <div key={k.id} className="between sub small">
            <span>{k.name}</span>
            <span>{formatBRL(k.cents)}</span>
          </div>
        ))}
    </li>
  );

  const net = r?.totals.netCents ?? 0;
  return (
    <div className="finance-v2 planning-v2 reports-v2">
      <h2>{title}</h2>
      <div className="seg no-print" role="group" aria-label="Período">
        <button type="button" className={mode === 'month' ? 'active' : ''} onClick={() => setMode('month')}>
          Mês
        </button>
        <button type="button" className={mode === 'year' ? 'active' : ''} onClick={() => setMode('year')}>
          Ano
        </button>
        <button type="button" className={mode === 'custom' ? 'active' : ''} onClick={() => setMode('custom')}>
          Período
        </button>
      </div>

      {mode === 'month' && <MonthNav month={month} onChange={setMonth} />}
      {mode === 'year' && (
        <div className="monthnav no-print">
          <button type="button" className="icon" aria-label="Ano anterior" onClick={() => setYear((y) => y - 1)}>
            ‹
          </button>
          <strong>{year}</strong>
          <button type="button" className="icon" aria-label="Próximo ano" onClick={() => setYear((y) => y + 1)}>
            ›
          </button>
        </div>
      )}
      {mode === 'custom' && (
        <div className="grid2 no-print">
          <label className="field">
            De
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="field">
            Até
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
        </div>
      )}
      {!valid && <p className="note danger">A data inicial precisa ser antes da final.</p>}
      <ErrorNote message={data.error} />
      <p className="small muted print-only-hint">
        {dayMonth(range.from)}/{range.from.slice(0, 4)} a {dayMonth(range.to)}/{range.to.slice(0, 4)}
      </p>

      {valid && r && (
        <>
          <section className="hero calm">
            <div className="hero-label">{net >= 0 ? 'Sobrou' : 'Faltou'}</div>
            <div className="hero-value">{formatBRL(Math.abs(net))}</div>
            <div className="hero-split">
              <div>
                <span className="hero-dot in-dot" />
                <span className="hero-sub">Entrou</span>
                <strong>{formatBRL(r.totals.incomeCents)}</strong>
                <span className="small muted"> {delta(r.totals.incomeCents, r.previous.incomeCents) ?? ''}</span>
              </div>
              <div>
                <span className="hero-dot out-dot" />
                <span className="hero-sub">Saiu</span>
                <strong>{formatBRL(r.totals.expenseCents)}</strong>
                <span className="small muted"> {delta(r.totals.expenseCents, r.previous.expenseCents) ?? ''}</span>
              </div>
            </div>
            <div className="hero-sub">Percentuais comparam com o período anterior de mesmo tamanho.</div>
          </section>

          {r.byMonth.length > 1 && (
            <section className="card stack">
              <strong>Mês a mês</strong>
              <Bars data={r.byMonth.map((m) => ({ label: shortMonth(m.month), a: m.incomeCents, b: m.expenseCents }))} />
              <span className="small muted">Verde: entrou. Vermelho: saiu.</span>
            </section>
          )}

          <section className="dashboard-panel">
          <h3>Para onde foi o dinheiro</h3>
          {r.expenseByCategory.length === 0 ? (
            <p className="muted">Sem saídas neste período.</p>
          ) : (
            <>
              <div className="chart-row">
                <Donut slices={slices} center={formatBRL(r.totals.expenseCents).replace(/R\$\s?/, '')} />
                <ul className="legend">
                  {slices.map((s, i) => (
                    <li key={s.label}>
                      <span className={`dot ${swatch(i)}`} />
                      <span className="grow">{s.label}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <ul className="list">{r.expenseByCategory.map(cat)}</ul>
            </>
          )}

          </section>
          {r.incomeByCategory.length > 0 && (
            <>
              <h3>De onde veio</h3>
              <ul className="list">
                {r.incomeByCategory.map((c) => (
                  <li key={c.name} className="row static">
                    <span className="grow">{c.name}</span>
                    <span className="small muted">{c.sharePct}%</span>
                    <span className="amount in">{formatBRL(c.cents)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {r.topExpenses.length > 0 && (
            <>
              <h3>Maiores gastos</h3>
              <ul className="list">
                {r.topExpenses.map((t, i) => (
                  <li key={i} className="row static">
                    <span className="date">{dayMonth(t.date)}</span>
                    <span className="grow">{t.description || 'Sem descrição'}</span>
                    <span className="amount">{formatBRL(t.cents)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {(r.tax.healthCents > 0 || r.tax.educationCents > 0 || r.tax.yieldsCents > 0) && (
            <>
              <h3>Apoio para o Imposto de Renda</h3>
              <ul className="list">
                <li className="row static">
                  <span className="grow">Saúde</span>
                  <span className="amount">{formatBRL(r.tax.healthCents)}</span>
                </li>
                <li className="row static">
                  <span className="grow">Educação</span>
                  <span className="amount">{formatBRL(r.tax.educationCents)}</span>
                </li>
                <li className="row static">
                  <span className="grow">Rendimentos</span>
                  <span className="amount in">{formatBRL(r.tax.yieldsCents)}</span>
                </li>
              </ul>
              <p className="small muted">Soma das categorias do app, só para facilitar a conversa com o contador. Não é orientação fiscal e nem tudo que está aí é dedutível.</p>
            </>
          )}

          <div className="stack no-print">
            <button type="button" className="btn primary wide" onClick={() => window.print()}>
              Imprimir ou salvar em PDF
            </button>
            <a className="btn wide" href={`/api/export?format=csv&from=${range.from}&to=${range.to}`} download>
              Baixar o extrato do período (planilha)
            </a>
          </div>
        </>
      )}
    </div>
  );
}
