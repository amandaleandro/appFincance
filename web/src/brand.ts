import type { Brand } from './api';

/** Marca e tipo de uso definidos no servidor (docs/MARCA.md). O padrão vale até a resposta chegar ou se ela falhar. */
let brand: Brand = { name: null, profile: 'personal', logo: false };

export const getBrand = () => brand;
export const isBusiness = () => brand.profile === 'business';
export const appName = () => brand.name ?? 'AppFinance';

export function setBrand(b: Brand): void {
  brand = b;
  if (b.name) {
    document.title = b.name;
    document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', b.name);
  }
}

/** Textos da tela de entrada. */
export function introTexts(b: Brand): { title: string; body: string } {
  return b.profile === 'business'
    ? { title: 'O dinheiro da empresa, com clareza.', body: 'Contas a pagar e a receber, vencimentos e relatórios num lugar só, para você e sua equipe.' }
    : { title: 'Seu dinheiro, com clareza.', body: 'Organize suas contas, acompanhe seus gastos e planeje suas metas.' };
}

const INVITE = /^#convite=([A-Za-z0-9_-]{43})$/;
/** O código vem depois do "#": essa parte do link não é enviada ao servidor. */
export const readInvite = (hash: string): string | undefined => INVITE.exec(hash)?.[1];
export const inviteLink = (origin: string, token: string) => `${origin}/#convite=${token}`;
