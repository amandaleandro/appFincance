import { formatBRL } from './format';

/** Cores das fatias (classes em styles.css, para valer no modo escuro e sem estilo inline). */
export const swatch = (i: number) => `sw${i % 8}`;

/** Cor fixa por categoria (a mesma em toda a tela), a partir do nome da categoria principal. */
export function categoryColor(name: string | undefined): string {
  if (!name) return 'sw6';
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return swatch(h);
}

export interface Slice {
  label: string;
  value: number;
}

/** Pizza em anel com o total no meio. */
export function Donut({ slices, center }: { slices: Slice[]; center?: string }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  const r = 15.9155; // circunferência 100: cada fatia é um % direto
  let acc = 0;
  return (
    <svg viewBox="0 0 42 42" className="donut" role="img" aria-label="Gastos por categoria">
      <circle cx="21" cy="21" r={r} className="donut-bg" fill="none" strokeWidth="6" />
      {total > 0 &&
        slices.map((s, i) => {
          const pct = (s.value / total) * 100;
          const el = (
            <circle
              key={s.label}
              cx="21"
              cy="21"
              r={r}
              fill="none"
              strokeWidth="6"
              className={`ring ${swatch(i)}`}
              strokeDasharray={`${Math.max(pct - 0.6, 0.1)} ${100 - Math.max(pct - 0.6, 0.1)}`}
              strokeDashoffset={25 - acc}
            />
          );
          acc += pct;
          return el;
        })}
      {center && (
        <text x="21" y="22.2" textAnchor="middle" className="donut-center">
          {center}
        </text>
      )}
    </svg>
  );
}

export interface BarPoint {
  label: string;
  a: number;
  b: number;
}

/** Barras agrupadas: a = entrou (verde), b = saiu (vermelho). */
export function Bars({ data }: { data: BarPoint[] }) {
  const max = Math.max(1, ...data.flatMap((d) => [d.a, d.b]));
  const W = 320;
  const H = 120;
  const slot = W / Math.max(1, data.length);
  const bw = Math.min(14, slot / 2.6);
  return (
    <svg viewBox={`0 0 ${W} ${H + 18}`} className="bars" role="img" aria-label="Entradas e saídas por mês">
      <line x1="0" y1={H} x2={W} y2={H} className="axis" />
      {data.map((d, i) => {
        const cx = slot * i + slot / 2;
        const ha = (d.a / max) * (H - 6);
        const hb = (d.b / max) * (H - 6);
        return (
          <g key={d.label}>
            <rect x={cx - bw - 1} y={H - ha} width={bw} height={ha} rx="2" className="bar-in">
              <title>{`${d.label}: entrou ${formatBRL(d.a)}`}</title>
            </rect>
            <rect x={cx + 1} y={H - hb} width={bw} height={hb} rx="2" className="bar-out">
              <title>{`${d.label}: saiu ${formatBRL(d.b)}`}</title>
            </rect>
            <text x={cx} y={H + 13} textAnchor="middle" className="axis-label">
              {d.label}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
