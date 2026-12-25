import { useState } from 'react';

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

export function Welcome({ name, business, readOnly, onClose }: { name: string; business: boolean; readOnly: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const steps = [
    ...(readOnly
      ? [
          { title: 'Acompanhe as contas', body: 'No Painel e em Lançamentos você vê o que entrou e o que saiu.' },
          { title: 'Veja os vencimentos', body: 'Em Vencimentos ficam as contas a pagar e a receber. Em Mais, os relatórios e a planilha.' },
        ]
      : [
          { title: 'Registre seu dia a dia', body: 'Use o botão + para registrar receitas e despesas.' },
          { title: 'Organize seus compromissos', body: 'Em Vencimentos, acompanhe contas a pagar e a receber.' },
          { title: 'Importe e proteja seus dados', body: 'Em Mais, importe extratos e guarde seus códigos de recuperação em Segurança.' },
        ]),
    ...(!standalone() ? [{ title: 'Use como aplicativo', body: 'No Safari do iPhone, toque em Compartilhar e Adicionar à Tela de Início.' }] : []),
  ];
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
      <div className="sheet welcome-v2" role="dialog" aria-modal="true" aria-label="Boas-vindas">
        <h2>Oi, {name}! 👋</h2>
        <p className="muted">Aqui você vê o que entrou, o que saiu e o que {business ? 'a empresa ainda vai' : 'ainda vai'} pagar ou receber, sem planilha.</p>
        <div className="welcome-step" aria-live="polite"><p className="small muted">Passo {step + 1} de {steps.length}</p><progress max={steps.length} value={step + 1} aria-label="Progresso do tutorial" /><h3>{steps[step]?.title}</h3><p>{steps[step]?.body}</p></div>
        <button type="button" className="btn primary wide" onClick={() => step === steps.length - 1 ? close() : setStep(v => v + 1)}>{step === steps.length - 1 ? 'Começar' : 'Continuar'}</button>
        <div className="between">{step > 0 && <button type="button" className="link" onClick={() => setStep(v => v - 1)}>Voltar</button>}<button type="button" className="link" onClick={close}>Pular tutorial</button></div>
      </div>
    </div>
  );
}
