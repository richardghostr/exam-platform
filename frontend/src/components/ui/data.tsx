"use client";

import clsx from "clsx";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

export type BadgeTone = "neutral" | "attention" | "done" | "ink" | "warning";

const BADGE: Record<BadgeTone, string> = {
  neutral: "bg-paper-deep text-graphite ring-seyes",
  attention: "bg-margin-soft text-margin ring-margin/25",
  done: "bg-valid-soft text-valid ring-valid/25",
  ink: "bg-seyes-soft text-ink ring-ink/20",
  warning: "bg-amber-soft text-amber ring-amber/25",
};

/** Pastille d'état. `tone` porte le sens ; le texte le dit aussi (jamais la couleur seule). */
export function Badge({ tone = "neutral", dot, children }: { tone?: BadgeTone; dot?: boolean; children: React.ReactNode }) {
  return (
    <span className={clsx("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.8125rem] font-semibold whitespace-nowrap ring-1 ring-inset", BADGE[tone])}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

/**
 * Chiffre clé. `tone="attention"` : quelque chose attend un humain (souligné au surligneur, chiffre en rouge).
 * Avec `href`, toute la tuile mène à l'endroit où agir.
 */
export function Stat({ value, label, hint, tone, href }: { value: number | string; label: string; hint?: React.ReactNode; tone?: "attention" | "done"; href?: string }) {
  const body = (
    <>
      <span className={clsx("figure block text-[2rem] leading-none", tone === "attention" ? "text-margin" : tone === "done" ? "text-valid" : "text-ink-deep")}>{value}</span>
      <span className={clsx("mt-2 block text-[0.9375rem] font-semibold text-ink-deep", tone === "attention" && "self-start")}>
        <span className={clsx(tone === "attention" && "highlighter")}>{label}</span>
      </span>
      {hint && <span className="mt-1 block text-sm text-graphite">{hint}</span>}
    </>
  );
  const box = "flex flex-col rounded-sheet border border-seyes bg-white px-5 py-4";
  return href ? (
    <Link href={href} className={clsx(box, "transition-colors hover:border-ink/50")}>
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}

/** Ligne de chiffre : valeur à gauche, libellé à droite, comme une ligne de relevé de notes. */
export function FigureRow({ value, label, tone }: { value: number | string; label: string; tone?: "attention" }) {
  return (
    <div className="flex items-baseline gap-4 border-b border-seyes-soft py-3 last:border-b-0">
      <span className={clsx("figure min-w-12 shrink-0 text-right text-2xl whitespace-nowrap", tone === "attention" ? "text-margin" : "text-ink")}>{value}</span>
      <span className="text-graphite">{label}</span>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string; count?: number; attention?: boolean }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="-mx-1 mb-6 flex gap-1 overflow-x-auto border-b border-seyes px-1">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={clsx(
            "-mb-px inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-[0.9375rem] transition-colors",
            value === t.id ? "border-ink font-semibold text-ink" : "border-transparent text-graphite hover:border-seyes hover:text-ink-deep",
          )}
        >
          {t.label}
          {t.count !== undefined && (
            <span className={clsx("figure rounded-full px-1.5 text-xs leading-5", t.attention ? "bg-margin-soft text-margin" : "bg-paper-deep text-graphite")}>{t.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Filtre exclusif (boutons radio présentés en segments). */
export function Segmented<T extends string>({ label, options, value, onChange }: { label: string; options: { id: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="flex w-fit max-w-full flex-wrap gap-1 rounded-sheet border border-seyes bg-paper-deep p-1">
        {options.map((o) => (
          <label
            key={o.id}
            className={clsx(
              "inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-control px-3 text-sm transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-ink",
              value === o.id ? "bg-white font-semibold text-ink-deep shadow-[0_1px_2px_rgb(16_25_54/0.08)]" : "text-graphite hover:text-ink-deep",
            )}
          >
            <input type="radio" name={name} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} className="sr-only" />
            {o.label}
            {o.count !== undefined && <span className="figure text-xs text-graphite-soft">{o.count}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Pager({ page, total, size, noun, onChange }: { page: number; total: number; size: number; noun: string; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const count = `${total} ${noun}${total > 1 ? "s" : ""}`;
  if (pages <= 1) return <p className="mt-3 text-sm text-graphite">{count}</p>;
  const nav = "inline-flex min-h-10 items-center gap-1 rounded-control border border-seyes bg-white px-3 font-semibold text-ink-deep hover:border-ink/60 disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center justify-between gap-3 text-sm">
      <span className="text-graphite">
        {count} · page <span className="figure">{page}</span> sur <span className="figure">{pages}</span>
      </span>
      <span className="flex gap-2">
        <button type="button" className={nav} disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft className="size-4" aria-hidden /> Précédent
        </button>
        <button type="button" className={nav} disabled={page >= pages} onClick={() => onChange(page + 1)}>
          Suivant <ChevronRight className="size-4" aria-hidden />
        </button>
      </span>
    </nav>
  );
}

/** Barre de progression : la valeur est aussi écrite (jamais la longueur seule). */
export function Meter({ value, max, label, tone }: { value: number; max: number; label: string; tone?: "attention" | "done" }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="flex items-center gap-3">
      <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} className="h-1.5 flex-1 overflow-hidden rounded-full bg-seyes-soft">
        <div className={clsx("h-full rounded-full transition-[width] duration-300", tone === "attention" ? "bg-margin" : tone === "done" ? "bg-valid" : "bg-ink")} style={{ width: `${pct}%` }} />
      </div>
      <span className="figure shrink-0 text-sm text-graphite">
        {value}/{max}
      </span>
    </div>
  );
}
