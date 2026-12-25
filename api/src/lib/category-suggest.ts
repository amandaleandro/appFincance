import type { Profile } from '../config.js';
import type { Tx } from '../db/client.js';
import { categories, categoryRules } from '../db/schema.js';
import { memoText, suggestCategory } from './categorize.js';

/**
 * Categoria provável para cada descrição: primeiro o que a própria pessoa ensinou
 * (a regra mais específica vence), depois as palavras do app, só se ela tiver a categoria.
 */
export async function suggestCategoriesFor(
  tx: Tx,
  list: { memo: string; kind: 'income' | 'expense' }[],
  profile: Profile,
): Promise<({ id: string; name: string } | null)[]> {
  const cats = await tx.select({ id: categories.id, name: categories.name, kind: categories.kind, parentId: categories.parentId }).from(categories);
  const rules = await tx.select({ pattern: categoryRules.pattern, categoryId: categoryRules.categoryId }).from(categoryRules);
  const nameOf = (c: (typeof cats)[number]) => {
    const parent = c.parentId ? cats.find((p) => p.id === c.parentId) : undefined;
    return parent ? `${parent.name} › ${c.name}` : c.name;
  };
  return list.map(({ memo, kind }) => {
    const text = memoText(memo);
    const learned = rules
      .filter((r) => text.includes(r.pattern))
      .sort((a, b) => b.pattern.length - a.pattern.length)
      .map((r) => cats.find((c) => c.id === r.categoryId))
      .find((c) => c && c.kind === kind);
    if (learned) return { id: learned.id, name: nameOf(learned) };
    const hit = suggestCategory(memo, kind, profile);
    if (!hit) return null;
    const parent = cats.find((c) => c.kind === kind && c.parentId === null && c.name === hit[0]);
    if (!parent) return null;
    const child = cats.find((c) => c.parentId === parent.id && c.name === hit[1]);
    return child ? { id: child.id, name: `${parent.name} › ${child.name}` } : { id: parent.id, name: parent.name };
  });
}
