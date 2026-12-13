"use client";

import clsx from "clsx";
import { useId, useState } from "react";

export type Bar = { key: string; label: string; full?: string; value: number; tone?: "attention" | "muted" };

/** Graduation lisible (1, 2, 5 × 10ⁿ) au-dessus du maximum. */
function niceMax(max: number) {
  if (max <= 4) return Math.max(1, max);
  const step = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * step >= max) return m * step;
  return max;
}

/**
 * Histogramme en barres verticales, une seule série, un seul axe.
 * Barres fines arrondies côté données, ancrées à la ligne de base ; grille discrète ; infobulle au survol
 * et au focus (zone de survol plus large que la barre) ; tableau équivalent pour les lecteurs d'écran.
 * Ne dessine rien d'inventé : sans valeur, `empty` explique pourquoi.
 */
export function BarChart({
  data,
  unit,
  title,
  empty,
  height = 168,
  labelEvery = 1,
}: {
  data: Bar[];
  unit: (n: number) => string;
  title: string;
  empty?: React.ReactNode;
  height?: number;
  labelEvery?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  const total = data.reduce((n, d) => n + d.value, 0);
  if (total === 0 && empty) {
    return <div className="grid place-items-center rounded-sheet bg-paper-deep px-4 text-center text-sm text-graphite" style={{ height }}>{empty}</div>;
  }
  const top = niceMax(Math.max(...data.map((d) => d.value)));
  const ticks = [0, top / 2, top].filter((t, i, a) => a.indexOf(t) === i && Number.isInteger(t));
  const plot = height - 24; // place pour les étiquettes de l'axe horizontal
  const current = hover !== null ? data[hover] : null;

  return (
    <figure className="relative" aria-labelledby={`${id}-cap`}>
      <figcaption id={`${id}-cap`} className="sr-only">{title}</figcaption>
      <div className="flex gap-2" aria-hidden>
        {/* Axe vertical : quelques graduations, rien de plus. */}
        <div className="figure relative w-8 shrink-0 text-right text-xs text-graphite-soft" style={{ height: plot }}>
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${100 - (t / top) * 100}%` }}>{t}</span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="absolute inset-x-0 top-0" style={{ height: plot }}>
            {ticks.map((t) => (
              <div key={t} className={clsx("absolute inset-x-0 border-t", t === 0 ? "border-graphite-soft/50" : "border-dashed border-seyes-soft")} style={{ top: `${100 - (t / top) * 100}%` }} />
            ))}
          </div>
          <div className="relative flex items-end" style={{ height: plot }} onMouseLeave={() => setHover(null)}>
            {data.map((d, i) => (
              <div key={d.key} className="flex h-full flex-1 items-end justify-center px-px" onMouseEnter={() => setHover(i)}>
                <div
                  className={clsx(
                    "w-full max-w-7 rounded-t-[4px] transition-colors",
                    d.tone === "attention" ? "bg-margin" : d.tone === "muted" ? "bg-seyes" : hover === i ? "bg-ink-hover" : "bg-ink",
                  )}
                  style={{ height: d.value ? `max(2px, ${(d.value / top) * 100}%)` : 0 }}
                />
              </div>
            ))}
          </div>
          <div className="flex pt-1.5">
            {data.map((d, i) => (
              <span key={d.key} className="figure flex-1 truncate text-center text-[0.6875rem] text-graphite-soft">
                {i % labelEvery === 0 || i === data.length - 1 ? d.label : ""}
              </span>
            ))}
          </div>
          {current && hover !== null && (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-control bg-night px-2.5 py-1.5 text-xs whitespace-nowrap text-white shadow-float"
              style={{ left: `${((hover + 0.5) / data.length) * 100}%` }}
            >
              <span className="block text-night-text">{current.full ?? current.label}</span>
              <span className="figure font-semibold">{unit(current.value)}</span>
            </div>
          )}
        </div>
      </div>
      <table className="sr-only">
        <caption>{title}</caption>
        <tbody>
          {data.map((d) => (
            <tr key={d.key}>
              <th scope="row">{d.full ?? d.label}</th>
              <td>{unit(d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** Répartition en une barre segmentée (parts d'un tout), avec légende écrite. */
export function SplitBar({ parts, label }: { parts: { key: string; label: string; value: number; className: string }[]; label: string }) {
  const total = parts.reduce((n, p) => n + p.value, 0);
  return (
    <div>
      <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-seyes-soft" role="img" aria-label={`${label} : ${parts.map((p) => `${p.label} ${p.value}`).join(", ")}`}>
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => <div key={p.key} className={p.className} style={{ width: `${(p.value / total) * 100}%` }} />)}
      </div>
      <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm" aria-hidden>
        {parts.map((p) => (
          <li key={p.key} className="inline-flex items-center gap-2 text-graphite">
            <span className={clsx("size-2.5 rounded-sm", p.className)} />
            {p.label} <span className="figure font-semibold text-ink-deep">{p.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
