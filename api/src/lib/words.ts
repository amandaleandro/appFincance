/** Textos em português simples, prontos para a tela. O front só mostra; quem decide o que dizer é o backend. */
const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const brl = (cents: number) => fmt.format(cents / 100).replace(/\u00a0/g, ' ');
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
