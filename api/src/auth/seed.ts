import { eq } from 'drizzle-orm';
import { categories, wallets } from '../db/schema.js';
import type { Tx } from '../db/client.js';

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

/** Cria o que falta da árvore padrão, sem mexer no que já existe. Devolve quantas categorias criou. */
export async function ensureDefaultCategories(tx: Tx, userId: string): Promise<number> {
  const existing = await tx
    .select({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId })
    .from(categories)
    .where(eq(categories.userId, userId));
  const key = (kind: string, name: string) => `${kind}|${name.toLowerCase()}`;
  const parents = new Map(existing.filter((c) => c.parentId === null).map((c) => [key(c.kind, c.name), c.id]));
  const children = new Set(existing.filter((c) => c.parentId !== null).map((c) => `${c.parentId}|${c.name.toLowerCase()}`));
  let added = 0;
  for (const kind of ['income', 'expense'] as const) {
    for (const [parentName, subs] of Object.entries(DEFAULT_TREE[kind])) {
      let parentId = parents.get(key(kind, parentName));
      if (!parentId) {
        const [row] = await tx.insert(categories).values({ userId, name: parentName, kind }).returning({ id: categories.id });
        parentId = row!.id;
        parents.set(key(kind, parentName), parentId);
        added++;
      }
      for (const sub of subs) {
        if (children.has(`${parentId}|${sub.toLowerCase()}`)) continue;
        await tx.insert(categories).values({ userId, name: sub, kind, parentId });
        added++;
      }
    }
  }
  return added;
}

/** Cria as duas carteiras e as categorias iniciais. Precisa rodar dentro de withUser (RLS). */
export async function seedNewUser(tx: Tx, userId: string): Promise<void> {
  await tx.insert(wallets).values([
    { userId, kind: 'business', name: 'Negócio' },
    { userId, kind: 'personal', name: 'Pessoal' },
  ]);
  await ensureDefaultCategories(tx, userId);
}
