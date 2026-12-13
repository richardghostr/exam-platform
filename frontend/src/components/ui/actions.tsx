"use client";

import clsx from "clsx";
import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

export type Variant = "primary" | "secondary" | "quiet" | "danger";
export type Size = "sm" | "md";

/** Classes communes aux boutons et aux liens présentés comme des boutons. */
export function buttonClass(variant: Variant = "primary", size: Size = "md", className?: string) {
  return clsx(
    "inline-flex items-center justify-center gap-2 rounded-control font-semibold whitespace-nowrap transition-[background-color,border-color,color,box-shadow] duration-150",
    "disabled:cursor-not-allowed disabled:opacity-55 aria-disabled:pointer-events-none aria-disabled:opacity-55",
    size === "md" ? "min-h-10 px-4 text-[0.9375rem]" : "min-h-8 px-3 text-sm",
    variant === "primary" && "bg-ink text-white shadow-[inset_0_-1px_0_rgb(0_0_0/0.25)] hover:bg-ink-hover active:bg-ink-deep",
    variant === "secondary" && "border border-seyes bg-white text-ink-deep hover:border-ink/60 hover:text-ink active:bg-paper-deep",
    variant === "quiet" && "px-2.5 text-ink hover:bg-seyes-soft active:bg-seyes",
    variant === "danger" && "border border-margin/40 bg-white text-margin hover:border-margin hover:bg-margin-soft",
    className,
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: Size; pending?: boolean };

export function Button({ variant = "primary", size = "md", pending, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button {...props} type={type} disabled={disabled || pending} aria-busy={pending || undefined} className={buttonClass(variant, size, className)}>
      {pending && <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden />}
      {children}
    </button>
  );
}

/** Lien présenté comme un bouton (navigation, pas d'action) : évite d'imbriquer un bouton dans un lien. */
/** `reload` : chargement complet de la page (nécessaire quand la page cible a d'autres en-têtes de sécurité). */
export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  children,
  className,
  reload = false,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  children: React.ReactNode;
  className?: string;
  reload?: boolean;
}) {
  const Tag = reload ? "a" : Link;
  return (
    <Tag href={href} className={buttonClass(variant, size, className)}>
      {children}
    </Tag>
  );
}

/** Bouton réduit à une icône : le libellé reste lisible par les lecteurs d'écran et en infobulle. */
export function IconButton({ label, children, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      title={label}
      {...props}
      className={clsx("inline-flex size-10 items-center justify-center rounded-control text-graphite transition-colors hover:bg-seyes-soft hover:text-ink-deep", className)}
    >
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

export type MenuItem = { label: string; onSelect: () => void; tone?: "danger"; icon?: React.ComponentType<{ className?: string }>; disabled?: boolean };

/**
 * Menu d'actions d'une ligne : garde les lignes légères, et les actions rares ou sensibles à un clic de plus.
 * Clavier : Entrée ou flèche bas ouvre, flèches pour se déplacer, Échap ferme et rend le focus au bouton.
 */
export function Menu({ label, items, align = "end" }: { label: string; items: MenuItem[]; align?: "start" | "end" }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>("[role=menuitem]:not(:disabled)")?.focus();
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function onKey(e: React.KeyboardEvent) {
    const all = [...(root.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]:not(:disabled)") ?? [])];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "Escape") {
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      all[(at + 1) % all.length]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      all[(at - 1 + all.length) % all.length]?.focus();
    } else if (e.key === "Tab") setOpen(false);
  }

  return (
    <div ref={root} className="relative inline-block" onKeyDown={onKey}>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        title={label}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex size-10 items-center justify-center rounded-control text-graphite transition-colors hover:bg-seyes-soft hover:text-ink-deep aria-expanded:bg-seyes-soft"
      >
        <MoreHorizontal className="size-5" aria-hidden />
        <span className="sr-only">{label}</span>
      </button>
      {open && (
        <div
          id={id}
          role="menu"
          aria-label={label}
          className={clsx(
            "absolute z-30 mt-1 min-w-56 animate-rise rounded-sheet border border-seyes bg-white p-1 shadow-float",
            align === "end" ? "right-0" : "left-0",
          )}
        >
          {items.map(({ label: text, onSelect, tone, icon: Icon, disabled }) => (
            <button
              key={text}
              type="button"
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                setOpen(false);
                onSelect();
              }}
              className={clsx(
                "flex min-h-10 w-full items-center gap-3 rounded-control px-3 text-left text-[0.9375rem] disabled:opacity-50",
                tone === "danger" ? "text-margin hover:bg-margin-soft focus:bg-margin-soft" : "text-ink-deep hover:bg-paper-deep focus:bg-paper-deep",
              )}
            >
              {Icon && <Icon className="size-4 shrink-0" />}
              {text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
