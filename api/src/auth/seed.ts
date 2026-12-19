import { categories, wallets } from '../db/schema.js';
import type { Tx } from '../db/client.js';

const INCOME = ['Mensalidades', 'Contratos', 'Outras receitas'];
const EXPENSE = [
  'Moradia',
  'Alimentação',
  'Transporte',
  'Saúde',
  'Lazer',
  'Educação',
  'Impostos',
  'Equipamentos',
  'Outras despesas',
];

/** Cria as duas carteiras e as categorias iniciais. Precisa rodar dentro de withUser (RLS). */
export async function seedNewUser(tx: Tx, userId: string): Promise<void> {
  await tx.insert(wallets).values([
    { userId, kind: 'business', name: 'Negócio' },
    { userId, kind: 'personal', name: 'Pessoal' },
  ]);
  await tx.insert(categories).values([
    ...INCOME.map((name) => ({ userId, name, kind: 'income' as const })),
    ...EXPENSE.map((name) => ({ userId, name, kind: 'expense' as const })),
  ]);
}
