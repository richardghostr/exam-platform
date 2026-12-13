"use client";

import clsx from "clsx";
import { Check, ChevronRight, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "./actions";

export type Crumb = { label: string; href?: string; onClick?: () => void };

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Fil d'Ariane" className="mb-3 text-sm">
      <ol className="flex flex-wrap items-center gap-1 text-graphite">
        {items.map((c, i) => (
          <li key={`${c.label}-${i}`} className="inline-flex items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 text-graphite-soft" aria-hidden />}
            {c.href ? (
              <Link href={c.href} className="rounded px-0.5 hover:text-ink hover:underline">
                {c.label}
              </Link>
            ) : c.onClick ? (
              <button type="button" onClick={c.onClick} className="rounded px-0.5 hover:text-ink hover:underline">
                {c.label}
              </button>
            ) : (
              <span aria-current="page" className="max-w-[16rem] truncate text-ink-deep">
                {c.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  crumbs,
  meta,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  crumbs?: Crumb[];
  meta?: React.ReactNode;
}) {
  return (
    <header className="mb-8">
      {crumbs && <Breadcrumbs items={crumbs} />}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="min-w-0 max-w-3xl">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="break-words">{title}</h1>
            {meta}
          </div>
          {description && <div className="mt-2 text-graphite">{description}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 sm:gap-3">{actions}</div>}
      </div>
    </header>
  );
}

/** Panneau : une surface blanche avec un titre de section. Le contenu décide de son propre espacement. */
export function Panel({
  title,
  description,
  action,
  children,
  className,
  flush,
  as: Tag = "section",
}: {
  title?: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
  as?: "section" | "div";
}) {
  const id = useId();
  return (
    <Tag aria-labelledby={title ? id : undefined} className={clsx("rounded-sheet border border-seyes bg-white", className)}>
      {title && (
        <div className={clsx("flex flex-wrap items-start justify-between gap-3 px-5 pt-4", flush ? "pb-3" : "pb-1")}>
          <div className="min-w-0">
            <h2 id={id} className="font-sans text-[0.9375rem] font-bold tracking-normal">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-sm text-graphite">{description}</p>}
          </div>
          {action}
        </div>
      )}
      <div className={flush ? "" : "px-5 pt-2 pb-5"}>{children}</div>
    </Tag>
  );
}

/**
 * Boîte de dialogue modale native : piège du focus, Échap et fond gérés par le navigateur.
 * `onClose` est appelé à chaque fermeture (Échap, bouton, clic sur le fond).
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
  footer?: React.ReactNode;
  size?: "md" | "lg";
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Effets de mise en page : la fenêtre s'ouvre et se ferme dans le même rendu que l'état qui la commande.
  useLayoutEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);
  // Next garde la page précédente montée mais masquée après une navigation : une fenêtre modale restée
  // ouverte y rendrait toute la nouvelle page inerte. Masquée ou démontée, elle se ferme.
  useLayoutEffect(() => {
    const d = ref.current;
    return () => {
      if (d?.open) d.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className={clsx(
        "m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] rounded-sheet border border-seyes bg-white p-0 text-ink-deep shadow-float open:animate-rise",
        size === "md" ? "max-w-lg" : "max-w-2xl",
      )}
    >
      {open && (
        <div className="flex max-h-[calc(100dvh-2rem)] flex-col">
          <div className="flex items-start justify-between gap-4 border-b border-seyes-soft px-6 pt-5 pb-4">
            <div>
              <h2 id={`${id}-title`}>{title}</h2>
              {description && <div className="mt-1 text-sm text-graphite">{description}</div>}
            </div>
            <button type="button" onClick={onClose} className="-mr-2 inline-flex size-10 shrink-0 items-center justify-center rounded-control text-graphite hover:bg-paper-deep" title="Fermer">
              <X className="size-5" aria-hidden />
              <span className="sr-only">Fermer</span>
            </button>
          </div>
          <div className="overflow-y-auto px-6 py-5">{children}</div>
          {footer && <div className="flex flex-wrap justify-end gap-3 border-t border-seyes-soft bg-paper px-6 py-4">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}

export type Step = { id: string; label: string; done: boolean; hint?: string; optional?: boolean };

/** Feuille de route : étapes ordonnées, chacune faite ou à faire, et cliquable pour y aller. */
export function Stepper({ steps, current, onSelect, label }: { steps: Step[]; current?: string; onSelect?: (id: string) => void; label: string }) {
  return (
    <nav aria-label={label}>
      <ol className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
        {steps.map((s, i) => {
          const active = s.id === current;
          const inner = (
            <>
              <span
                className={clsx(
                  "figure inline-flex size-7 shrink-0 items-center justify-center rounded-full text-sm",
                  s.done ? "bg-valid text-white" : active ? "bg-ink text-white" : "border border-seyes bg-white text-graphite",
                )}
                aria-hidden
              >
                {s.done ? <Check className="size-4" /> : i + 1}
              </span>
              <span className="min-w-0 text-left">
                <span className={clsx("block text-sm leading-tight", active ? "font-bold text-ink-deep" : "font-semibold text-ink-deep")}>{s.label}</span>
                <span className={clsx("block text-xs", s.done ? "text-valid" : "text-graphite")}>{s.hint ?? (s.done ? "Fait" : s.optional ? "Facultatif" : "À faire")}</span>
              </span>
            </>
          );
          const box = clsx(
            "flex min-h-14 w-full items-center gap-3 rounded-sheet border px-3 py-2 transition-colors",
            active ? "border-ink bg-white shadow-[inset_0_-2px_0_var(--color-ink)]" : "border-seyes bg-white hover:border-ink/50",
          );
          return (
            <li key={s.id}>
              {onSelect ? (
                <button type="button" aria-current={active ? "step" : undefined} onClick={() => onSelect(s.id)} className={box}>
                  {inner}
                </button>
              ) : (
                <div aria-current={active ? "step" : undefined} className={box}>
                  {inner}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

type ConfirmOptions = { title: string; body?: React.ReactNode; confirm: string; tone?: "danger" | "primary" };

/**
 * Confirmation d'une action dans la page (au lieu de window.confirm) : titre, conséquence, bouton nommé par l'action.
 * Usage : const [ask, confirmation] = useConfirm(); … if (await ask({ … })) …; et rendre {confirmation}.
 */
export function useConfirm(): [(o: ConfirmOptions) => Promise<boolean>, React.ReactNode] {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ ...o, resolve })), []);
  const done = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };
  const node = (
    <Dialog
      open={state !== null}
      onClose={() => done(false)}
      title={state?.title ?? ""}
      footer={
        <>
          <Button variant="secondary" onClick={() => done(false)}>Annuler</Button>
          <Button variant={state?.tone === "danger" ? "danger" : "primary"} onClick={() => done(true)}>{state?.confirm}</Button>
        </>
      }
    >
      {state?.body && <div className="text-[0.9375rem] text-ink-deep">{state.body}</div>}
    </Dialog>
  );
  return [ask, node];
}
