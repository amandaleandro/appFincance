import { useRef, useState } from 'react';
import { api, errorMessage, type GoalsData, type ImportItem, type InvestmentsData, type ImportPreview, type ImportResult, type Wallet } from '../api';
import { AccountPicker, chosenAccountId, ErrorNote, MoneyInput, Icon } from '../components';
import { dayMonth, formatBRL, maskMoney, parseBRL } from '../format';
import { useLoad } from '../hooks';

const MAX_BYTES = 2_000_000;
const MAX_PDF_BYTES = 1_000_000;

/** Lê o arquivo como UTF-8 e, se não for válido, como Windows-1252 (comum em OFX antigo). */
async function readText(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 5));
  if (String.fromCharCode(...head) === '%PDF-') {
    let bin = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `pdf:base64,${btoa(bin)}`;
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

const STATUS: Record<ImportItem['status'], string> = {
  new: 'Novo',
  duplicate: 'Já importado',
  match: 'Você já tinha lançado isto',
  bill: 'É uma conta sua de Vencimentos',
};

export function Import({ wallets, onChanged }: { wallets: Wallet[]; onChanged: () => void }) {
  const [walletId, setWalletId] = useState(() => chosenAccountId(wallets));
  const [content, setContent] = useState<string>();
  const [fileName, setFileName] = useState<string>();
  const [preview, setPreview] = useState<ImportPreview>();
  const invs = useLoad(() => api.get<InvestmentsData>('/api/investments'), []);
  const goalsData = useLoad(() => api.get<GoalsData>('/api/goals'), []);
  const [invChoice, setInvChoice] = useState<Record<string, string>>({});
  const [goalChoice, setGoalChoice] = useState<Record<string, string>>({});
  const [overrides, setOverrides] = useState<Record<string, 'new' | 'skip'>>({});
  const [result, setResult] = useState<ImportResult>();
  const [balInput, setBalInput] = useState('');
  const [balNeg, setBalNeg] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);

  function reset() {
    setContent(undefined);
    setFileName(undefined);
    setPreview(undefined);
    setOverrides({});
    setInvChoice({});
    setResult(undefined);
    setError(undefined);
    if (input.current) input.current.value = '';
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(undefined);
    setResult(undefined);
    setPreview(undefined);
    setOverrides({});
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    if (file.size > (isPdf ? MAX_PDF_BYTES : MAX_BYTES)) return setError('Arquivo grande demais. Exporte um período menor.');
    setBusy(true);
    try {
      const text = await readText(file);
      setContent(text);
      setFileName(file.name);
      const pv = await api.post<ImportPreview>('/api/imports/preview', { walletId, content: text });
      setPreview(pv);
      setBalNeg((pv.statementBalance?.cents ?? 0) < 0);
      setBalInput(pv.statementBalance ? maskMoney(String(Math.abs(pv.statementBalance.cents))) : '');
      setInvChoice(Object.fromEntries(pv.items.filter((i) => i.invest?.suggestedId).map((i) => [i.fitid, i.invest!.suggestedId!])));
    } catch (err) {
      setError(errorMessage(err));
      setContent(undefined);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!content) return;
    setBusy(true);
    setError(undefined);
    try {
      const typed = parseBRL(balInput);
      const typedCents = typed === null ? null : balNeg ? -typed : typed;
      const detected = preview?.statementBalance ?? null;
      const sameAsStatement = detected !== null && typedCents === detected.cents;
      const done = await api.post<ImportResult>('/api/imports/confirm', {
        walletId,
        content,
        overrides,
        investments: Object.fromEntries(Object.entries(invChoice).filter(([, v]) => v)),
        goals: Object.fromEntries(Object.entries(goalChoice).filter(([, v]) => v)),
        setBalance: sameAsStatement,
        // saldo digitado à mão: vale para ESTA conta, hoje (antes ia para o total de todas as contas)
        ...(typedCents !== null && !sameAsStatement ? { typedBalanceCents: typedCents } : {}),
      });
      setResult(done);
      setPreview(undefined);
      setContent(undefined);
      onChanged();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (fitid: string, value: 'new' | 'skip') =>
    setOverrides((o) => {
      const next = { ...o };
      if (next[fitid] === value) delete next[fitid];
      else next[fitid] = value;
      return next;
    });

  const pending = preview ? preview.items.filter((i) => i.status !== 'duplicate') : [];

  return (
    <>
      <h2>Importar extrato</h2>
      <p className="muted">Baixe o extrato no app do seu banco (Nubank, Mercado Pago…) e envie aqui. O app separa o que é novo e não repete o que você já lançou.</p>
      <ol className="steps small muted">
        <li>Escolha a conta.</li>
        <li>Envie o arquivo do extrato (PDF, OFX ou CSV).</li>
        <li>Confira o resumo e toque em Confirmar. Nada muda antes disso, e pode enviar o mesmo arquivo de novo sem medo.</li>
      </ol>

      <AccountPicker accounts={wallets} value={walletId} onChange={setWalletId} label="De qual conta é este extrato?" />

      <label className={`dropzone${busy ? ' busy' : ''}`}>
        <span className="dropzone-icon" aria-hidden="true">
          <Icon name="upload" size={26} />
        </span>
        <strong>{busy ? 'Lendo o arquivo…' : 'Escolher o arquivo do extrato'}</strong>
        <span className="small muted">PDF, OFX ou CSV, direto do app do seu banco</span>
        <input
          ref={input}
          className="sr-only"
          type="file"
          accept=".ofx,.csv,.txt,.pdf,text/csv,text/plain,application/x-ofx,application/pdf"
          disabled={busy}
          onChange={(e) => void pick(e.target.files?.[0])}
        />
      </label>

      <ErrorNote message={error} />
      {busy && <p className="muted">Lendo o extrato…</p>}

      {result && (
        <section className="card" role="status">
          <strong>Pronto! Importação concluída.</strong>
          <ul className="plain small">
            <li>{result.imported} lançamento(s) novo(s) na sua conta.</li>
            {result.reconciled > 0 && <li>{result.reconciled} já estavam lançados por você e foram só conferidos.</li>}
            {result.billsPaid > 0 && <li>{result.billsPaid} vencimento(s) marcado(s) como pago(s) ou recebido(s).</li>}
            {result.invested > 0 && <li>{result.invested} aplicação(ões) ou resgate(s) foram para os investimentos.</li>}
            {(result.toGoals ?? 0) > 0 && <li>{result.toGoals} valor(es) somado(s) nas metas.</li>}
            {result.transfers > 0 && <li>{result.transfers} transferência(s) entre suas contas, que não contam como gasto.</li>}
            {result.duplicates > 0 && <li>{result.duplicates} já tinham sido importados antes.</li>}
            {result.skipped > 0 && <li>{result.skipped} que você pulou.</li>}
          </ul>
          {result.balanceCents !== undefined && <p className="small">Saldo da conta agora: <strong>{formatBRL(result.balanceCents)}</strong>.</p>}
          <p className="small muted">Os novos podem ficar sem categoria. Toque em um lançamento no Início para escolher a categoria.</p>
          <button type="button" className="btn" onClick={reset}>
            Importar outro
          </button>
        </section>
      )}

      {preview && (
        <>
          <section className="card stack-tight">
            <strong>{fileName}</strong>
            <p>
              Achei <strong>{preview.counts.new}</strong> movimentação(ões) nova(s)
              {preview.counts.match + preview.counts.bill > 0 && (
                <>
                  , <strong>{preview.counts.match + preview.counts.bill}</strong> que já estava(m) lançada(s) por você ou em Vencimentos
                </>
              )}
              {preview.counts.duplicate > 0 && (
                <>
                  , e <strong>{preview.counts.duplicate}</strong> que já tinha(m) sido importada(s)
                </>
              )}
              .
            </p>
            {preview.counts.own > 0 && <p className="small muted">{preview.counts.own} são transferências entre suas contas e não contam como gasto.</p>}
            <p className="small muted">Está tudo certo? Role até o fim e toque em Confirmar. Para mudar alguma linha, toque em “Ajustar”.</p>
          </section>

          <ul className="list">
            {pending.map((i) => (
              <li key={i.fitid} className={overrides[i.fitid] === 'skip' ? 'inactive' : ''}>
                <div className="row static">
                  <span className="date">{dayMonth(i.date)}</span>
                  <span className="grow">
                    <span>{i.memo || (i.kind === 'income' ? 'Entrada' : 'Saída')}</span>
                    <span className="small muted">
                      {i.own ? 'Entre contas suas: não conta como gasto' : STATUS[i.status]}
                      {i.match ? ` (${dayMonth(i.match.occurredOn)}, ${i.match.description || 'sem descrição'})` : ''}
                    </span>
                    {i.invest && !i.own && <span className="small">Parece {i.invest.kind === 'deposit' ? 'uma aplicação' : 'um resgate'}: escolha abaixo onde guardar.</span>}
                    {i.category && !i.own && <span className="small">Categoria: {i.category}</span>}
                    {i.bill && (
                      <span className="small">
                        {i.bill.name}
                        {i.bill.totalCount > 1 ? `, parcela ${i.bill.number} de ${i.bill.totalCount}` : ''}: mesmo valor, vence{' '}
                        {dayMonth(i.bill.dueOn)}. Ao confirmar, isso fica como pago/recebido.
                      </span>
                    )}
                  </span>
                  <span className={i.kind === 'income' ? 'ok amount' : 'amount'}>
                    {i.kind === 'income' ? '+' : '−'} {formatBRL(i.amountCents)}
                  </span>
                </div>
                <details className="adjust pad" open={Boolean(i.invest && !i.own)}>
                  <summary>Ajustar</summary>
                {i.invest && !i.own && (
                  <label className="field pad">
                    {i.invest.kind === 'deposit' ? 'Aplicação: guardar em' : 'Resgate: tirar de'}
                    <select value={invChoice[i.fitid] ?? ''} onChange={(e) => setInvChoice((c) => ({ ...c, [i.fitid]: e.target.value }))}>
                      <option value="">Não é investimento (contar como {i.kind === 'income' ? 'ganho' : 'gasto'})</option>
                      {(invs.data?.items ?? [])
                        .filter((x) => x.status === 'active')
                        .map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {i.invest?.kind === 'deposit' && !i.own && (goalsData.data?.items ?? []).some((g) => g.status === 'active') && (
                  <label className="field pad">
                    Contar como aporte numa meta (opcional)
                    <select value={goalChoice[i.fitid] ?? ''} onChange={(e) => setGoalChoice((c) => ({ ...c, [i.fitid]: e.target.value }))}>
                      <option value="">Nenhuma</option>
                      {(goalsData.data?.items ?? [])
                        .filter((g) => g.status === 'active')
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                <div className="pad actions">
                  {i.own ? (
                    <label className="small">
                      <input type="checkbox" checked={overrides[i.fitid] === 'new'} onChange={() => toggle(i.fitid, 'new')} /> Contar como gasto mesmo assim
                    </label>
                  ) : null}
                  {i.status === 'match' || i.status === 'bill' ? (
                    <label className="small">
                      <input
                        type="checkbox"
                        checked={overrides[i.fitid] === 'new'}
                        onChange={() => toggle(i.fitid, 'new')}
                      />{' '}
                      {i.status === 'bill' ? 'Não é essa conta, é outro gasto' : 'Não é o mesmo, é outro lançamento'}
                    </label>
                  ) : null}
                  <label className="small">
                    <input type="checkbox" checked={overrides[i.fitid] === 'skip'} onChange={() => toggle(i.fitid, 'skip')} />{' '}
                    Não importar esta linha
                  </label>
                </div>
                </details>
              </li>
            ))}
          </ul>

          {pending.length === 0 ? (
            <p className="muted">Tudo neste arquivo já estava importado.</p>
          ) : (
            <>
              <div className="card stack-tight">
                <label className="field">
                  Quer acertar o saldo da conta? (opcional)
                  <MoneyInput value={balInput} onChange={setBalInput} />
                </label>
                <label className="row static">
                  <input type="checkbox" checked={balNeg} onChange={(e) => setBalNeg(e.target.checked)} />
                  <span>O saldo está negativo</span>
                </label>
                <span className="small muted">
                  {preview.statementBalance
                    ? `O extrato informa ${formatBRL(preview.statementBalance.cents)}${preview.statementBalance.on ? ` em ${dayMonth(preview.statementBalance.on)}` : ''}. Já deixei preenchido. Corrija se o seu banco mostrar outro valor.`
                    : 'Este extrato não informa o saldo. Se quiser, digite o que aparece no seu banco. Ou deixe em branco.'}
                </span>
              </div>
              <button type="button" className="btn primary wide" disabled={busy} onClick={() => void confirm()}>
                Confirmar importação
              </button>
            </>
          )}
          <button type="button" className="link" onClick={reset}>
            Cancelar
          </button>
        </>
      )}
    </>
  );
}
