"use client";

import { Radar, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useNow } from "@/lib/use-now";
import { useExams, type ExamSummary } from "@/lib/exams";
import { formatRelative, formatWindow, plural } from "@/lib/format";
import { PhaseBadge } from "./exam-table";
import { Badge, EmptyState, Meter, Notice, Panel, Skeleton, Stat } from "./ui";

/**
 * Surveillance : examens ouverts, copies en cours, signaux à examiner. Tout vient de l'API.
 * Un signal est un fait observé (onglet quitté, visage absent…) à examiner par un humain, pas une fraude.
 */
export function MonitoringBoard({ base }: { base: string }) {
  const exams = useExams();
  const now = useNow();
  if (exams.isPending) return <Skeleton lines={8} label="Chargement de la surveillance…" />;
  if (exams.isError) return <Notice tone="error" title="Impossible de charger les examens.">{exams.error.message}</Notice>;
  const all = exams.data;
  const open = all.filter((e) => e.phase === "open").sort((a, b) => a.closes_at.localeCompare(b.closes_at));
  const flagged = all.filter((e) => e.open_incidents > 0).sort((a, b) => b.open_incidents - a.open_incidents);
  const composing = open.reduce((n, e) => n + e.in_progress, 0);
  const signals = flagged.reduce((n, e) => n + e.open_incidents, 0);

  return (
    <div className="flex flex-col gap-6">
      <Notice tone="info" title="Un signal n'est pas une preuve.">
        Les signaux décrivent ce qui a été observé pendant l&apos;épreuve. Chacun doit être examiné, et chaque décision est motivée et tracée.
      </Notice>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat value={open.length} label={open.length > 1 ? "examens ouverts" : "examen ouvert"} />
        <Stat value={composing} label={composing > 1 ? "copies en cours" : "copie en cours"} hint="Étudiants en train de composer" />
        <Stat value={signals} label={signals > 1 ? "signaux à examiner" : "signal à examiner"} tone={signals ? "attention" : undefined} />
      </div>

      <Panel title="En cours maintenant" description="Triés par heure de fermeture." flush>
        {open.length === 0 ? (
          <p className="px-5 pb-5 text-sm text-graphite">Aucun examen n&apos;est ouvert en ce moment.</p>
        ) : (
          <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
            {open.map((e) => (
              <LiveRow key={e.id} exam={e} base={base} now={now} />
            ))}
          </ul>
        )}
      </Panel>

      <Panel title="Signaux à examiner" description="Examens dont au moins un signal attend une décision, ouverts ou fermés." flush>
        {flagged.length === 0 ? (
          <div className="px-5 pb-5">
            <EmptyState compact icon={ShieldCheck} title="Rien à examiner.">
              Les signaux des examens surveillés apparaîtront ici.
            </EmptyState>
          </div>
        ) : (
          <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
            {flagged.map((e) => (
              <li key={e.id}>
                <Link href={`${base}/${e.id}?tab=incidents`} className="flex flex-wrap items-center gap-3 px-5 py-3 hover:bg-paper">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-ink">{e.title}</span>
                    <span className="text-sm text-graphite">{e.owner_name} · {formatWindow(e.opens_at, e.closes_at)}</span>
                  </span>
                  <PhaseBadge phase={e.phase} />
                  <Badge tone="warning">
                    <Radar className="size-3.5" aria-hidden /> {plural(e.open_incidents, "signal", "signaux")}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function LiveRow({ exam: e, base, now }: { exam: ExamSummary; base: string; now: number }) {
  return (
    <li className="grid gap-3 px-5 py-4 md:grid-cols-[1fr_12rem_auto] md:items-center">
      <div className="min-w-0">
        <Link href={`${base}/${e.id}?tab=attempts`} className="font-semibold text-ink hover:underline">
          {e.title}
        </Link>
        <p className="text-sm text-graphite">
          {e.owner_name} · ferme {formatRelative(e.closes_at, now)}
        </p>
      </div>
      <div>
        <p className="mb-1 text-xs text-graphite">Copies remises</p>
        <Meter value={e.submitted} max={e.assigned_students} label={`Copies remises pour ${e.title}`} />
      </div>
      <div className="flex flex-wrap gap-1.5 md:justify-end">
        <Badge tone={e.in_progress ? "done" : "neutral"} dot={e.in_progress > 0}>
          {plural(e.in_progress, "en cours", "en cours")}
        </Badge>
        {e.open_incidents > 0 && (
          <Link href={`${base}/${e.id}?tab=incidents`}>
            <Badge tone="warning">
              <Radar className="size-3.5" aria-hidden /> {plural(e.open_incidents, "signal", "signaux")}
            </Badge>
          </Link>
        )}
      </div>
    </li>
  );
}
