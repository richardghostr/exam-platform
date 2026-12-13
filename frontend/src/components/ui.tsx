"use client";

import clsx from "clsx";
import Link from "next/link";
import { forwardRef, useId } from "react";

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "quiet" | "danger";
  pending?: boolean;
};

export function Button({ variant = "primary", pending, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      className={clsx(
        "inline-flex min-h-10 items-center justify-center gap-2 rounded-control px-4 text-[0.9375rem] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60",
        variant === "primary" && "bg-ink text-white hover:bg-ink-hover",
        variant === "secondary" && "border border-seyes bg-white text-ink-deep hover:border-ink hover:text-ink",
        variant === "quiet" && "px-2 text-ink hover:bg-seyes-soft",
        variant === "danger" && "border border-margin bg-white text-margin hover:bg-margin-soft",
        className,
      )}
    >
      {pending && <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
      {children}
    </button>
  );
}

type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string };

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, className, ...props }, ref) {
  const id = useId();
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink-deep">
        {label}
      </label>
      <input
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...props}
        className={clsx(
          "min-h-11 rounded-control border bg-white px-3 text-base text-ink-deep placeholder:text-graphite-soft",
          error ? "border-margin" : "border-seyes hover:border-graphite-soft focus:border-ink",
        )}
      />
      {hint && !error && (
        <p id={`${id}-hint`} className="text-sm text-graphite">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-sm text-margin">
          {error}
        </p>
      )}
    </div>
  );
});

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & { label: string };

export function Select({ label, className, children, ...props }: SelectProps) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink-deep">
        {label}
      </label>
      <select
        id={id}
        {...props}
        className="min-h-11 rounded-control border border-seyes bg-white px-3 text-base text-ink-deep hover:border-graphite-soft focus:border-ink"
      >
        {children}
      </select>
    </div>
  );
}

export function Notice({ tone = "info", children }: { tone?: "info" | "error" | "success"; children: React.ReactNode }) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={clsx(
        "border-l-[3px] px-4 py-3 text-[0.9375rem]",
        tone === "error" && "border-margin bg-margin-soft text-ink-deep",
        tone === "success" && "border-valid bg-valid-soft text-ink-deep",
        tone === "info" && "border-ink bg-seyes-soft text-ink-deep",
      )}
    >
      {children}
    </div>
  );
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-seyes pb-5">
      <div className="max-w-2xl">
        <h1>{title}</h1>
        {description && <p className="mt-2 text-graphite">{description}</p>}
      </div>
      {actions && <div className="flex gap-3">{actions}</div>}
    </header>
  );
}

/** Ligne de chiffre : valeur à gauche, libellé à droite, comme une ligne de relevé de notes. */
export function FigureRow({ value, label, tone }: { value: number | string; label: string; tone?: "attention" }) {
  return (
    <div className="flex items-baseline gap-4 border-b border-seyes-soft py-3 last:border-b-0">
      <span className={clsx("figure min-w-12 shrink-0 whitespace-nowrap text-right text-2xl", tone === "attention" ? "text-margin" : "text-ink")}>{value}</span>
      <span className="text-graphite">{label}</span>
    </div>
  );
}

export function Loading({ label = "Chargement…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-10 text-graphite">
      <span className="size-5 animate-spin rounded-full border-2 border-ink border-r-transparent" aria-hidden />
      {label}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="paper-seyes rounded-sheet border border-seyes px-6 py-10">
      <div className="max-w-md bg-paper/90 p-1">
        <h3>{title}</h3>
        {children && <div className="mt-2 text-graphite">{children}</div>}
      </div>
    </div>
  );
}

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string; error?: string };

export function Textarea({ label, hint, error, className, ...props }: TextareaProps) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-semibold text-ink-deep">
        {label}
      </label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-desc` : undefined}
        {...props}
        className={clsx(
          "min-h-24 rounded-control border bg-white px-3 py-2 text-base text-ink-deep placeholder:text-graphite-soft",
          error ? "border-margin" : "border-seyes hover:border-graphite-soft focus:border-ink",
        )}
      />
      {(hint || error) && (
        <p id={`${id}-desc`} className={clsx("text-sm", error ? "text-margin" : "text-graphite")}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

export function Checkbox({ label, hint, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1">
      <input type="checkbox" {...props} className="mt-1 size-4 shrink-0 accent-ink" />
      <span>
        <span className="text-ink-deep">{label}</span>
        {hint && <span className="block text-sm text-graphite">{hint}</span>}
      </span>
    </label>
  );
}

/** Pastille d'état. `tone` porte le sens : à traiter (marge), terminé (valide), neutre. */
export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "attention" | "done" | "ink"; children: React.ReactNode }) {
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-control px-2 py-0.5 text-sm font-semibold whitespace-nowrap",
        tone === "neutral" && "bg-paper-deep text-graphite",
        tone === "attention" && "bg-margin-soft text-margin",
        tone === "done" && "bg-valid-soft text-valid",
        tone === "ink" && "bg-seyes-soft text-ink",
      )}
    >
      {children}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="mb-6 flex flex-wrap gap-1 border-b border-seyes">
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={clsx(
            "-mb-px min-h-10 border-b-2 px-3 text-[0.9375rem]",
            value === t.id ? "border-ink font-semibold text-ink" : "border-transparent text-graphite hover:text-ink-deep",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Pager({ page, total, size, noun, onChange }: { page: number; total: number; size: number; noun: string; onChange: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const count = `${total} ${noun}${total > 1 ? "s" : ""}`;
  if (pages <= 1) return <p className="mt-3 text-sm text-graphite">{count}</p>;
  return (
    <nav aria-label="Pagination" className="mt-4 flex flex-wrap items-center gap-3 text-sm">
      <Button variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Précédent</Button>
      <span className="text-graphite">Page {page} sur {pages} — {count}</span>
      <Button variant="secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Suivant</Button>
    </nav>
  );
}

/** Lien présenté comme un bouton (navigation, pas d'action) : évite d'imbriquer un bouton dans un lien. */
/** `reload` : chargement complet de la page (nécessaire quand la page cible a d'autres en-têtes de sécurité). */
export function ButtonLink({ href, variant = "primary", children, className, reload = false }: { href: string; variant?: "primary" | "secondary"; children: React.ReactNode; className?: string; reload?: boolean }) {
  const Tag = reload ? "a" : Link;
  return (
    <Tag
      href={href}
      className={clsx(
        "inline-flex min-h-10 items-center justify-center gap-2 rounded-control px-4 text-[0.9375rem] font-semibold transition-colors",
        variant === "primary" ? "bg-ink text-white hover:bg-ink-hover" : "border border-seyes bg-white text-ink-deep hover:border-ink hover:text-ink",
        className,
      )}
    >
      {children}
    </Tag>
  );
}
