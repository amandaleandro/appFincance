import { useState } from 'react';
import { api, errorMessage, type NotePreview, type NoteResult, type Wallet } from '../api';
import { AccountPicker, ErrorNote, chosenAccountId } from '../components';
import { dayMonth, formatBRL } from '../format';

const EXAMPLE = `Dezembro
Entradas
Ana 150 pix
Saídas
05/12 aluguel 1.200,00
Mercado 89,90`;

export function Notes({ wallets, onChanged }: { wallets: Wallet[]; onChanged: () => void }) {
  const [walletId, setWalletId] = useState(() => chosenAccountId(wallets));
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<NotePreview>();
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<NoteResult>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function run<T>(action: () => Promise<T>, done: (r: T) => void) {
    setBusy(true);
    setError(undefined);
    try {
      done(await action());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const toggle = (line: number) =>
    setSkip((s) => {
      const n = new Set(s);
      if (n.has(line)) n.delete(line);
      else n.add(line);
      return n;
    });

  function reset() {
    setText('');
    setPreview(undefined);
    setSkip(new Set());
    setResult(undefined);
    setError(undefined);
  }

  const fresh = preview?.items.filter((i) => !i.duplicate) ?? [];
  const toSave = fresh.filter((i) => !skip.has(i.line)).length;

  return (
    <>
      <h2>Colar do Notas</h2>
      <p className="muted">
        Abra a nota, selecione tudo, copie e cole aqui. O app entende linhas como <em>05/12 aluguel 1.200,00</em> ou{' '}
        <em>Mercado 89,90</em>. Títulos como “Entradas”, “Saídas” e o nome do mês ajudam a separar. Você confere antes de lançar.
      </p>

      {result ? (
        <section className="card" role="status">
          <strong>Pronto!</strong>
          <p>
            {result.imported} lançada(s)
            {result.duplicates > 0 ? `, ${result.duplicates} já existiam` : ''}
            {result.skipped > 0 ? `, ${result.skipped} puladas` : ''}
            {result.ignored > 0 ? `, ${result.ignored} linhas sem valor ficaram de fora` : ''}.
          </p>
          <p className="small muted">Toque em um lançamento em Lançamentos para ajustar categoria, valor ou data.</p>
          <button type="button" className="btn" onClick={reset}>
            Colar outra nota
          </button>
        </section>
      ) : (
        <>
          <AccountPicker accounts={wallets} value={walletId} onChange={setWalletId} label="Lançar em qual conta" />
          <label className="field">
            Texto da nota
            <textarea
              className="notes-box"
              rows={8}
              value={text}
              maxLength={30000}
              placeholder={EXAMPLE}
              onChange={(e) => {
                setText(e.target.value);
                setPreview(undefined);
              }}
            />
          </label>
          <ErrorNote message={error} />
          <button
            type="button"
            className="btn primary wide"
            disabled={busy || !text.trim()}
            onClick={() => void run(() => api.post<NotePreview>('/api/notes/preview', { text }), (p) => { setPreview(p); setSkip(new Set()); })}
          >
            Ver prévia
          </button>
        </>
      )}

      {preview && !result && (
        <>
          {preview.total === 0 ? (
            <p className="muted">Não achei nenhuma linha com valor. Confira se cada linha tem o número, por exemplo “Mercado 89,90”.</p>
          ) : (
            <p className="small muted">
              {fresh.length} nova(s)
              {preview.duplicates > 0 ? `, ${preview.duplicates} já lançada(s) (ficam de fora)` : ''}. Desmarque o que não quiser lançar.
            </p>
          )}
          <ul className="list">
            {preview.items.map((i) => (
              <li key={i.line} className={i.duplicate || skip.has(i.line) ? 'inactive' : ''}>
                <label className="row">
                  <input type="checkbox" checked={!i.duplicate && !skip.has(i.line)} disabled={i.duplicate} onChange={() => toggle(i.line)} />
                  <span className="date">{dayMonth(i.date)}</span>
                  <span className="grow">
                    <span>{i.description}</span>
                    <span className="small muted">
                      {i.duplicate ? 'Já está lançado' : i.category ?? (i.kind === 'income' ? 'Entrada sem categoria' : 'Sem categoria')}
                    </span>
                  </span>
                  <span className={i.kind === 'income' ? 'ok amount' : 'amount'}>
                    {i.kind === 'income' ? '+' : '−'} {formatBRL(i.amountCents)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {preview.ignored.length > 0 && (
            <details className="small muted">
              <summary>{preview.ignored.length} linha(s) sem valor, ignoradas</summary>
              <ul className="plain">
                {preview.ignored.map((g) => (
                  <li key={g.line}>{g.text}</li>
                ))}
              </ul>
            </details>
          )}
          {toSave > 0 && (
            <button
              type="button"
              className="btn primary wide"
              disabled={busy}
              onClick={() =>
                void run(
                  () => api.post<NoteResult>('/api/notes/confirm', { text, skip: [...skip], walletId }),
                  (r) => {
                    setResult(r);
                    setPreview(undefined);
                    onChanged();
                  },
                )
              }
            >
              Lançar {toSave} {toSave === 1 ? 'lançamento' : 'lançamentos'}
            </button>
          )}
        </>
      )}
    </>
  );
}
