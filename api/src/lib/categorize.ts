type Kind = 'income' | 'expense';

/** Sem acento, minúsculas e espaços simples: base para comparar descrições do extrato. */
export const normalizeText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/** [categoria, subcategoria]. A subcategoria é opcional: sem ela, vale só a categoria. */
type Rule = { kind: Kind; re: RegExp; to: [string, string] };

// Só palavras claras. Pix para pessoas fica sem categoria de propósito: não dá para adivinhar.
const RULES: Rule[] = [
  { kind: 'expense', re: /supermerc|mercado(?! ?livre| ?pago)|atacad|assai|atacadao|(?<!pagamento )carrefour|pao de acucar|hortifrut|padaria|acougue|sacolao|emporio/, to: ['Alimentação', 'Mercado'] },
  { kind: 'expense', re: /restaurante|lanchonete|ifood|rappi|pizz|hamburg|burger|sorvet|cafeteria|churrasc|\bbar\b|pastel|acai|sushi|doceria/, to: ['Alimentação', 'Restaurantes e delivery'] },
  { kind: 'expense', re: /drogaria|drogasil|farmacia|\braia\b|pacheco|pague menos/, to: ['Saúde', 'Farmácia'] },
  { kind: 'expense', re: /fisioterap|clinica|medic|consulta|laborat|odont|dentist|hospital|psicolog|nutri/, to: ['Saúde', 'Consultas e exames'] },
  { kind: 'expense', re: /combustiv|auto posto|\bposto\b|ipiranga|shell|petrobras|gasolina/, to: ['Transporte', 'Combustível'] },
  { kind: 'expense', re: /estacionament|pedagio|sem parar|conectcar/, to: ['Transporte', 'Estacionamento e pedágio'] },
  { kind: 'expense', re: /\buber\b|99 ?pop|99 ?app|cabify|localiza|movida|unidas|rent a car/, to: ['Transporte', 'Aplicativo e aluguel de carro'] },
  { kind: 'expense', re: /meli\+|assinatura|netflix|spotify|youtube|disney|hbo|globoplay|amazon prime|google one/, to: ['Lazer', 'Assinaturas'] },
  { kind: 'expense', re: /ingresso|cinema|teatro|sympla|eventim/, to: ['Lazer', 'Ingressos e passeios'] },
  { kind: 'expense', re: /\btim\b|\bclaro\b|\bvivo\b|oi fibra|internet|\benel\b|cemig|copel|sabesp|copasa|saneamento|comgas/, to: ['Moradia', 'Contas da casa'] },
  { kind: 'expense', re: /aluguel|condominio|imobiliar/, to: ['Moradia', 'Aluguel e condomínio'] },
  { kind: 'income', re: /rendimento/, to: ['Outras receitas', 'Rendimentos'] },
];

export function suggestCategory(memo: string, kind: Kind): [string, string] | null {
  const text = normalizeText(memo);
  for (const r of RULES) if (r.kind === kind && r.re.test(text)) return r.to;
  return null;
}

/** O nome da pessoa dona da conta aparece na descrição (Pix para si mesma)? Exige nome e sobrenome. */
export function mentionsHolder(memo: string, holders: string[]): boolean {
  const text = normalizeText(memo);
  return holders.map(normalizeText).some((h) => h.split(' ').length >= 2 && text.includes(h));
}

/** Descrição sem acento, sem números (datas, ids) e sem pontuação: base para aprender e casar regras. */
export const memoText = (memo: string) =>
  normalizeText(memo.replace(/\d+/g, ' '))
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** Chave de aprendizado de uma descrição. Devolve null se sobrar pouco texto para ser confiável. */
export function ruleKey(memo: string): string | null {
  const key = memoText(memo).slice(0, 80).trim();
  return key.length >= 4 ? key : null;
}

/**
 * Linhas do extrato que são dinheiro indo para (ou voltando de) uma aplicação:
 * não são gasto nem ganho. Só palavras claras; na dúvida devolve null e a linha segue como lançamento comum.
 */
export function investmentHint(memo: string, kind: Kind): 'deposit' | 'withdrawal' | null {
  const t = ` ${memoText(memo)} `;
  if (kind === 'income') return /\b(resgate|resgat\w*|retirada)\b/.test(t) ? 'withdrawal' : null;
  return /\b(aplicacao|aplicado|rdb|cdb|lci|lca|tesouro|cofrinho|caixinha|dinheiro reservado|investimento|renda fixa)\b/.test(t)
    ? 'deposit'
    : null;
}
