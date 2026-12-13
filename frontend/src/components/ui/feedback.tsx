"use client";

import clsx from "clsx";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from "lucide-react";

export type Tone = "info" | "error" | "success" | "warning";

const NOTICE: Record<Tone, { box: string; icon: React.ComponentType<{ className?: string }>; iconClass: string }> = {
  info: { box: "border-seyes bg-white", icon: Info, iconClass: "text-ink" },
  success: { box: "border-valid/30 bg-valid-soft", icon: CheckCircle2, iconClass: "text-valid" },
  warning: { box: "border-amber/30 bg-amber-soft", icon: AlertTriangle, iconClass: "text-amber" },
  error: { box: "border-margin/30 bg-margin-soft", icon: OctagonAlert, iconClass: "text-margin" },
};

/** Message en ligne. Une erreur est annoncée immédiatement (role=alert) ; le reste poliment (role=status). */
export function Notice({ tone = "info", title, children, action }: { tone?: Tone; title?: string; children?: React.ReactNode; action?: React.ReactNode }) {
  const { box, icon: Icon, iconClass } = NOTICE[tone];
  return (
    <div role={tone === "error" ? "alert" : "status"} className={clsx("flex gap-3 rounded-sheet border px-4 py-3 text-[0.9375rem] text-ink-deep", box)}>
      <Icon className={clsx("mt-0.5 size-[1.125rem] shrink-0", iconClass)} aria-hidden />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={clsx(title && "mt-0.5 text-graphite")}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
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

/** Squelette de chargement : annonce le chargement aux lecteurs d'écran, montre la forme du contenu à venir. */
export function Skeleton({ lines = 3, className, label = "Chargement…" }: { lines?: number; className?: string; label?: string }) {
  return (
    <div role="status" className={clsx("flex flex-col gap-3", className)}>
      <span className="sr-only">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton h-4" style={{ width: `${92 - ((i * 17) % 40)}%` }} aria-hidden />
      ))}
    </div>
  );
}

/** État vide : dit ce qui manque et comment y remédier. */
export function EmptyState({ title, children, icon: Icon, action, compact }: { title: string; children?: React.ReactNode; icon?: React.ComponentType<{ className?: string }>; action?: React.ReactNode; compact?: boolean }) {
  return (
    <div className={clsx("rounded-sheet border border-dashed border-seyes bg-white text-center", compact ? "px-5 py-6" : "px-6 py-12")}>
      {Icon && <Icon className="mx-auto mb-3 size-8 text-ink/70" aria-hidden />}
      <h3 className="mx-auto max-w-md">{title}</h3>
      {children && <div className="mx-auto mt-2 max-w-md text-graphite">{children}</div>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
