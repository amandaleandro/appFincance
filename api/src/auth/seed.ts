import { eq } from 'drizzle-orm';
import { categories, wallets } from '../db/schema.js';
import type { Profile } from '../config.js';
import { lockData, type Tx } from '../db/client.js';

type Kind = 'income' | 'expense';

/** Categorias iniciais e suas subcategorias (um nível). */
export const DEFAULT_TREE: Record<Kind, Record<string, string[]>> = {
  income: {
    Mensalidades: [],
    Contratos: [],
    'Outras receitas': ['Rendimentos'],
  },
  expense: {
    Moradia: ['Aluguel e condomínio', 'Contas da casa'],
    Alimentação: ['Mercado', 'Restaurantes e delivery'],
    Transporte: ['Combustível', 'Estacionamento e pedágio', 'Aplicativo e aluguel de carro'],
    Saúde: ['Farmácia', 'Consultas e exames'],
    Lazer: ['Assinaturas', 'Ingressos e passeios'],
    Educação: [],
    Impostos: [],
    Equipamentos: [],
    'Outras despesas': [],
  },
};

/** Árvore para quem usa o app na empresa (APP_PROFILE=business). */
export const BUSINESS_TREE: Record<Kind, Record<string, string[]>> = {
  income: {
    Vendas: ['Produtos', 'Serviços'],
    'Contratos e mensalidades': [],
    'Outras receitas': ['Rendimentos'],
  },
  expense: {
    'Fornecedores e estoque': [],
    'Salários e encargos': ['Salários', 'Encargos e benefícios', 'Prestadores de serviço'],
    'Retirada dos sócios': [],
    'Impostos e taxas': ['Impostos', 'Tarifas de banco e cartão'],
    'Aluguel e contas': ['Aluguel e condomínio', 'Luz, água e internet'],
    'Marketing e vendas': [],
    'Sistemas e assinaturas': [],
    'Transporte e entregas': ['Combustível', 'Fretes e entregas'],
    'Contador e jurídico': [],
    'Equipamentos e manutenção': [],
    'Outras despesas': [],
  },
};

const TREES = { personal: DEFAULT_TREE, business: BUSINESS_TREE };

/** Cria o que falta da árvore padrão, sem mexer no que já existe. Devolve quantas categorias criou. */
export async function ensureDefaultCategories(tx: Tx, userId: string, profile: Profile): Promise<number> {
  await lockData(tx, userId);
  const existing = await tx
    .select({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId })
    .from(categories)
    .where(eq(categories.userId, userId));
  const key = (kind: string, name: string) => `${kind}|${name.toLowerCase()}`;
  const parents = new Map(existing.filter((c) => c.parentId === null).map((c) => [key(c.kind, c.name), c.id]));
  // O nome não se repete dentro do mesmo tipo, nem entre categoria e subcategoria.
  const taken = new Set(existing.map((c) => key(c.kind, c.name)));
  let added = 0;
  for (const kind of ['income', 'expense'] as const) {
    for (const [parentName, subs] of Object.entries(TREES[profile][kind])) {
      let parentId = parents.get(key(kind, parentName));
      if (!parentId) {
        if (taken.has(key(kind, parentName))) continue;
        const [row] = await tx.insert(categories).values({ userId, name: parentName, kind }).returning({ id: categories.id });
        parentId = row!.id;
        parents.set(key(kind, parentName), parentId);
        taken.add(key(kind, parentName));
        added++;
      }
      for (const sub of subs) {
        if (taken.has(key(kind, sub))) continue;
        await tx.insert(categories).values({ userId, name: sub, kind, parentId });
        taken.add(key(kind, sub));
        added++;
      }
    }
  }
  return added;
}

/** Cria as duas carteiras e as categorias iniciais. Precisa rodar dentro de withUser (RLS). */
export async function seedNewUser(tx: Tx, userId: string, profile: Profile = 'personal'): Promise<void> {
  await tx.insert(wallets).values([
    { userId, kind: 'business', name: 'Negócio' },
    // 'personal' é a conta padrão do app; na empresa ela só muda de nome
    { userId, kind: 'personal', name: profile === 'business' ? 'Conta principal' : 'Pessoal' },
  ]);
  await ensureDefaultCategories(tx, userId, profile);
}
