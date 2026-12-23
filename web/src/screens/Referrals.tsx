import { useState } from 'react';
import { PARTNERS, SUPPORT } from '../partners';

/** Indicações de parceiros (com aviso de publicidade) e apoio voluntário por Pix. */
export function Referrals() {
  const [copied, setCopied] = useState(false);

  async function copyPix() {
    try {
      await navigator.clipboard.writeText(SUPPORT.pixKey);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* sem permissão para copiar: a chave continua visível para copiar à mão */
    }
  }

  return (
    <>
      <h2>Indicações e apoio</h2>

      {PARTNERS.length > 0 && (
        <>
          <p className="notice small">
            <strong>Publicidade.</strong> Alguns destes links são de parceiros. Se você contratar, o app pode receber uma comissão, sem custo extra
            para você. Nada do que você registra no app é enviado aos parceiros.
          </p>
          <ul className="list">
            {PARTNERS.map((p) => (
              <li key={p.id} className="partner">
                <div className="grow">
                  <span className="tag">{p.tag}</span>
                  <strong>{p.name}</strong>
                  <span className="small muted">{p.blurb}</span>
                </div>
                <a className="btn primary" href={p.url} target="_blank" rel="noopener noreferrer sponsored">
                  {p.cta}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}

      {SUPPORT.pixKey.trim() !== '' && (
        <section className="card stack-tight">
          <h3>Apoie o app</h3>
          <p className="small muted">{SUPPORT.message}</p>
          <div className="pix-key">
            <code>{SUPPORT.pixKey}</code>
            <button type="button" className="btn" onClick={() => void copyPix()}>
              {copied ? 'Copiado!' : 'Copiar chave Pix'}
            </button>
          </div>
        </section>
      )}
    </>
  );
}
