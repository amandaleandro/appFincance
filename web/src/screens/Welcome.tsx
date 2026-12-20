const KEY = 'welcomeSeen';

export function shouldWelcome(): boolean {
  try {
    return localStorage.getItem(KEY) !== '1';
  } catch {
    return false; // sem armazenamento, melhor não mostrar toda vez
  }
}

const standalone = () =>
  window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

export function Welcome({ name, onClose }: { name: string; onClose: () => void }) {
  function close() {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* sem armazenamento: aparece de novo, sem problema */
    }
    onClose();
  }
  return (
    <div className="backdrop">
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Boas-vindas">
        <h2>Oi, {name}! 👋</h2>
        <p className="muted">Aqui você vê o que entrou, o que saiu e o que ainda vai pagar ou receber, sem planilha.</p>
        <ol className="plain stack-tight">
          <li>
            <strong>Lance o dia a dia</strong>
            <span className="small muted"> com o botão + na tela inicial. Leva uns 5 segundos.</span>
          </li>
          <li>
            <strong>Vencimentos</strong>
            <span className="small muted"> guarda o que vai entrar ou sair: uma vez, parcelado ou todo mês.</span>
          </li>
          <li>
            <strong>Importe o extrato</strong>
            <span className="small muted"> em Mais. Nubank ou Mercado Pago, PDF, OFX ou CSV. O app não duplica o que já está lá.</span>
          </li>
          <li>
            <strong>Guarde seus códigos de recuperação</strong>
            <span className="small muted"> em Mais › Segurança. Se perder o celular, são eles que devolvem o acesso.</span>
          </li>
          {!standalone() && (
            <li>
              <strong>Instale no iPhone</strong>
              <span className="small muted"> no Safari: toque em Compartilhar (o quadrado com a seta) e depois em “Adicionar à Tela de Início”. Assim abre como um app.</span>
            </li>
          )}
        </ol>
        <button type="button" className="btn primary wide" onClick={close}>
          Começar
        </button>
      </div>
    </div>
  );
}
