/**
 * Indicações de parceiros e apoio voluntário (tela Mais › Indicações e apoio).
 *
 * Como usar: preencha PARTNERS com os parceiros reais (só links https que você mesma contratou
 * ou recebeu do programa de afiliados) e, se quiser receber apoio, a sua chave Pix em SUPPORT.pixKey.
 * Enquanto os dois estiverem vazios, a tela nem aparece no menu.
 *
 * Regras que a tela já segue: aviso de publicidade sempre visível, nenhum dado do app é enviado ao
 * parceiro, e o link abre fora do app.
 */
export interface Partner {
  id: string;
  name: string;
  /** Uma frase simples: o que é e para quem serve. */
  blurb: string;
  /** Rótulo curto do tipo de serviço. */
  tag: 'Contador' | 'MEI' | 'Imposto de Renda' | 'Conta' | 'Investir' | 'Curso';
  /** Texto do botão. */
  cta: string;
  /** Link completo (https). */
  url: string;
}

export const PARTNERS: Partner[] = [
  // Exemplo (apague os // para usar):
  // {
  //   id: 'contador',
  //   name: 'Nome do contador parceiro',
  //   blurb: 'Abre e regulariza MEI e faz a declaração de Imposto de Renda.',
  //   tag: 'Contador',
  //   cta: 'Falar com o contador',
  //   url: 'https://exemplo.com.br/?ref=seu-codigo',
  // },
];

export const SUPPORT = {
  /** Chave Pix para apoio voluntário. Deixe vazio para não mostrar. */
  pixKey: '',
  message: 'O app é feito e mantido com carinho. Se ele te ajuda, você pode apoiar com qualquer valor. É totalmente opcional.',
};

export const hasReferrals = PARTNERS.length > 0 || SUPPORT.pixKey.trim() !== '';
