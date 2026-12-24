import { maskMoney } from './format';
import type { Category } from './api';
import type { ReactNode } from 'react';
import { monthLabel, shiftMonth } from './format';

const PATHS: Record<string, ReactNode> = {
  home: <path d="M3 11.5 12 4l9 7.5M5.5 10v9.5h13V10M10 19.5v-5h4v5" />,
  receipt: <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3zM9 8h6M9 12h6" />,
  users: <path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.8c1.9.7 3.1 2.4 3.5 5.2" />,
  doc: <path d="M7 3h7l4 4v14H7zM14 3v4h4M9.5 12h5M9.5 16h5" />,
  more: <path d="M5 12h.01M12 12h.01M19 12h.01" />,
  wallet: <path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13V8H6.5A2.5 2.5 0 0 1 4 7.5zM15.5 13.5h.01" />,
  target: <path d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM12 12h.01" />,
  trend: <path d="M3 17l6-6 4 4 8-8M15 7h6v6" />,
  upload: <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />,
  download: <path d="M12 4v12M7 11l5 5 5-5M5 20h14" />,
  sliders: <path d="M5 6h9M18 6h1M5 12h2M11 12h8M5 18h11M20 18h-1M14 4v4M9 10v4M16 16v4" />,
  shield: <path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6zM9 12l2 2 4-4" />,
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0" />,
  copy: <path d="M9 9h10v11H9zM5 15V4h10" />,
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  tag: <path d="M3 12V4h8l10 10-8 8zM7.5 8h.01" />,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  card: <path d="M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18M7 15h3" />,
  meal: <path d="M7 3v7M5 3v5a2 2 0 0 0 4 0V3M7 10v11M17 3c-2.2 2-2.2 7 0 9v9" />,
  chevron: <path d="M9 6l6 6-6 6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M6 13l6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  alert: <path d="M12 8v5M12 16.5h.01M10.3 4.5 2.8 18a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.5a2 2 0 0 0-3.4 0z" />,
};

export function Icon({ name, size = 22 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

/** "larissa.silva@x.com" -> "Larissa"; nomes normais ficam como estão. */
export function firstName(displayName: string): string {
  const base = displayName.includes('@') ? displayName.split('@')[0]! : displayName;
  const word = base.split(/[\s._-]+/)[0] ?? base;
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : '';
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}

export const initial = (name: string) => name.trim().charAt(0).toUpperCase() || '?';

export function MonthNav({ month, onChange }: { month: string; onChange: (m: string) => void }) {
  return (
    <div className="monthnav">
      <button type="button" className="icon" aria-label="Mês anterior" onClick={() => onChange(shiftMonth(month, -1))}>
        ‹
      </button>
      <strong>{monthLabel(month)}</strong>
      <button type="button" className="icon" aria-label="Próximo mês" onClick={() => onChange(shiftMonth(month, 1))}>
        ›
      </button>
    </div>
  );
}

export function ErrorNote({ message }: { message?: string }) {
  return message ? (
    <p className="note danger" role="alert">
      {message}
    </p>
  ) : null;
}

/** Largura da barra em passos de 10%, porque a CSP não permite estilo inline. */
export const barClass = (done: number, total: number) =>
  `w${total > 0 ? Math.min(100, Math.max(0, Math.round((done / total) * 10) * 10)) : 0}`;

/** Barra com cor: laranja a partir de 80% e vermelha ao passar do limite. */
export const limitClass = (spent: number, limit: number) =>
  `${barClass(spent, limit)} ${spent > limit ? 'over' : limit > 0 && spent / limit >= 0.8 ? 'warn' : ''}`.trim();

export const percent = (done: number, total: number) => (total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0);

/** Lista de categorias do tipo escolhido, com as subcategorias agrupadas embaixo da categoria. */
export function CategorySelect({
  categories,
  kind,
  value,
  onChange,
}: {
  categories: Category[];
  kind: 'income' | 'expense';
  value: string;
  onChange: (id: string) => void;
}) {
  const mine = categories.filter((c) => c.kind === kind);
  const tops = mine.filter((c) => c.parentId === null);
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Sem categoria</option>
      {tops.map((t) => {
        const subs = mine.filter((c) => c.parentId === t.id);
        if (subs.length === 0) {
          return (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          );
        }
        return (
          <optgroup key={t.id} label={t.name}>
            <option value={t.id}>{t.name} (geral)</option>
            {subs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </optgroup>
        );
      })}
    </select>
  );
}

/** Campo de valor com máscara: digite só números e ele monta "10.000,00". */
export function MoneyInput({
  value,
  onChange,
  ...rest
}: { value: string; onChange: (v: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  return (
    <input
      {...rest}
      inputMode="numeric"
      autoComplete="off"
      placeholder={rest.placeholder ?? '0,00'}
      value={value && /^\d+([.,]\d{1,2})?$/.test(value) ? maskMoney(String(Math.round(Number(value.replace(',', '.')) * 100))) : value}
      onChange={(e) => onChange(maskMoney(e.target.value))}
    />
  );
}

/** Conta escolhida por último neste aparelho (se ainda existir), senão a primeira. */
export function chosenAccountId(list: { id: string }[] | undefined): string {
  const stored = (() => {
    try {
      return localStorage.getItem('accountId');
    } catch {
      return null;
    }
  })();
  return list?.find((a) => a.id === stored)?.id ?? list?.[0]?.id ?? '';
}

/** Seletor de conta: só aparece quando há mais de uma. */
export function AccountPicker({
  accounts,
  value,
  onChange,
  label = 'Conta',
}: {
  accounts: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  if (accounts.length < 2) return null;
  return (
    <label className="field">
      {label}
      <select
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          try {
            localStorage.setItem('accountId', e.target.value);
          } catch {
            /* sem armazenamento */
          }
        }}
      >
        {accounts.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
    </label>
  );
}
