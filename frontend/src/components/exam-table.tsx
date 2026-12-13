"use client";

import clsx from "clsx";
import { ClipboardList, Radar } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { PHASE_LABEL, points, useExams, type ExamSummary, type Phase } from "@/lib/exams";
import { formatDuration, formatWindow, plural } from "@/lib/format";
import { Badge, EmptyState, Meter, Notice, Pager, SearchField, Segmented, Skeleton, type BadgeTone } from "./ui";

const PHASE_TONE: Record<Phase, BadgeTone> = {
  draft: "neutral",
  scheduled: "ink",
  open: "done",
  closed: "neutral",
  archived: "neutral",
};

export function PhaseBadge({ phase }: { phase: Phase }) {
  return (
    <Badge tone={PHASE_TONE[phase]} dot={phase === "open"}>
      {PHASE_LABEL[phase]}
    </Badge>
  );
}

/** Ce qui attend l'enseignant sur un examen, en mots (jamais la couleur seule). */
function Followups({ e }: { e: ExamSummary }) {
  const out: React.ReactNode[] = [];
  if (e.pending_reviews) out.push(<Badge key="g" tone="attention">{plural(e.pending_reviews, "réponse à corriger", "réponses à corriger")}</Badge>);
  if (e.open_incidents)
    out.push(
      <Badge key="i" tone="warning">
        <Radar className="size-3.5" aria-hidden /> {plural(e.open_incidents, "signal", "signaux")}
      </Badge>,
    );
  if (e.phase === "closed" && !e.results_published && e.submitted > 0) out.push(<Badge key="p" tone="ink">Résultats à publier</Badge>);
  if (e.results_published) out.push(<span key="r" className="text-sm text-valid">Résultats publiés</span>);
  return out.length ? <div className="flex flex-wrap items-center gap-1.5">{out}</div> : <span className="text-sm text-graphite-soft max-md:hidden">—</span>;
}

/** Liste d'examens : chaque chiffre vient de l'API (copies remises, réponses à corriger, signaux). */
export function ExamTable({ exams, base, showOwner = false }: { exams: ExamSummary[]; base: string; showOwner?: boolean }) {
  return (
    <>
      {/* Mobile : cartes empilées, les informations utiles d'abord. */}
      <ul className="flex flex-col gap-3 md:hidden">
        {exams.map((e) => (
          <li key={e.id} className="relative rounded-sheet border border-seyes bg-white p-4">
            <div className="flex items-start justify-between gap-3">
              <Link href={`${base}/${e.id}`} className="font-semibold text-ink after:absolute after:inset-0 hover:underline">
                {e.title}
              </Link>
              <PhaseBadge phase={e.phase} />
            </div>
            <p className="mt-1 text-sm text-graphite">
              {formatWindow(e.opens_at, e.closes_at)}
              {showOwner && ` · ${e.owner_name}`}
            </p>
            <div className="mt-3">
              <Meter value={e.submitted} max={e.assigned_students} label={`Copies remises pour ${e.title}`} />
            </div>
            <div className="mt-3">
              <Followups e={e} />
            </div>
          </li>
        ))}
      </ul>

      {/* Ordinateur et tablette : tableau. */}
      <div className="hidden overflow-hidden rounded-sheet border border-seyes bg-white md:block">
        <table className="w-full border-collapse text-left">
          <thead className="bg-paper-deep text-sm text-graphite">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-semibold">Examen</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">État</th>
              <th scope="col" className="hidden px-4 py-2.5 font-semibold lg:table-cell">Fenêtre</th>
              <th scope="col" className="w-44 px-4 py-2.5 font-semibold">Copies remises</th>
              <th scope="col" className="px-4 py-2.5 font-semibold">À suivre</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-seyes-soft">
            {exams.map((e) => (
              <tr key={e.id} className="align-top transition-colors hover:bg-paper">
                <td className="px-4 py-3">
                  <Link href={`${base}/${e.id}`} className="font-semibold text-ink hover:underline">
                    {e.title}
                  </Link>
                  <span className="block text-sm text-graphite">
                    {plural(e.question_count, "question")} · {points(e.max_points)} {e.max_points > 1 ? "pts" : "pt"} · {formatDuration(e.duration_minutes)}
                    {showOwner && ` · ${e.owner_name}`}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <PhaseBadge phase={e.phase} />
                </td>
                <td className="hidden px-4 py-3 text-sm text-graphite lg:table-cell">{formatWindow(e.opens_at, e.closes_at)}</td>
                <td className="px-4 py-3">
                  <Meter value={e.submitted} max={e.assigned_students} label={`Copies remises pour ${e.title}`} />
                  {e.in_progress > 0 && <span className="mt-1 block text-sm text-graphite">{plural(e.in_progress, "copie en cours", "copies en cours")}</span>}
                </td>
                <td className="px-4 py-3">
                  <Followups e={e} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Filter = "all" | "todo" | Phase;
const PAGE = 20;

/**
 * Liste complète avec filtres, recherche et pagination (côté client : la liste d'un établissement tient en mémoire).
 * `?filtre=todo` ouvre directement les examens qui attendent une action.
 */
export function ExamBrowser({ base, showOwner = false, empty }: { base: string; showOwner?: boolean; empty: React.ReactNode }) {
  const params = useSearchParams();
  const [filter, setFilter] = useState<Filter>((params.get("filtre") as Filter | null) ?? "all");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const current = useExams();
  const archived = useExams(filter === "archived" ? "archived" : undefined);
  const source = filter === "archived" ? archived : current;

  const all = useMemo(() => current.data ?? [], [current.data]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: all.length, todo: 0 };
    for (const e of all) {
      c[e.phase] = (c[e.phase] ?? 0) + 1;
      if (e.pending_reviews || e.open_incidents || (e.phase === "closed" && !e.results_published && e.submitted > 0)) c.todo += 1;
    }
    return c;
  }, [all]);

  const shown = useMemo(() => {
    const needle = q.trim().toLocaleLowerCase("fr");
    return (source.data ?? []).filter((e) => {
      if (filter === "todo" && !(e.pending_reviews || e.open_incidents || (e.phase === "closed" && !e.results_published && e.submitted > 0))) return false;
      if (filter !== "all" && filter !== "todo" && filter !== "archived" && e.phase !== filter) return false;
      return !needle || e.title.toLocaleLowerCase("fr").includes(needle) || e.owner_name.toLocaleLowerCase("fr").includes(needle);
    });
  }, [source.data, filter, q]);

  const pageItems = shown.slice((page - 1) * PAGE, page * PAGE);
  const choose = (f: Filter) => {
    setFilter(f);
    setPage(1);
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <Segmented<Filter>
          label="Afficher"
          value={filter}
          onChange={choose}
          options={[
            { id: "all", label: "Tous", count: counts.all },
            { id: "todo", label: "À traiter", count: counts.todo },
            { id: "draft", label: "Brouillons", count: counts.draft ?? 0 },
            { id: "scheduled", label: "Programmés", count: counts.scheduled ?? 0 },
            { id: "open", label: "Ouverts", count: counts.open ?? 0 },
            { id: "closed", label: "Fermés", count: counts.closed ?? 0 },
            { id: "archived", label: "Archivés" },
          ]}
        />
        <SearchField
          label={showOwner ? "Rechercher un examen ou un enseignant" : "Rechercher un examen"}
          placeholder={showOwner ? "Titre ou enseignant" : "Titre de l'examen"}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
          className="lg:w-72"
        />
      </div>

      {source.isPending ? (
        <Skeleton lines={8} label="Chargement des examens…" />
      ) : source.isError ? (
        <Notice tone="error" title="Impossible de charger les examens.">{source.error.message}</Notice>
      ) : (source.data ?? []).length === 0 && filter === "all" ? (
        <EmptyState icon={ClipboardList} title="Aucun examen pour l'instant.">{empty}</EmptyState>
      ) : shown.length === 0 ? (
        <EmptyState compact title={q ? `Aucun examen ne correspond à « ${q} ».` : "Aucun examen dans cette catégorie."}>
          {q ? "Vérifiez l'orthographe ou changez de catégorie." : filter === "todo" ? "Rien n'attend d'action de votre part." : "Choisissez une autre catégorie."}
        </EmptyState>
      ) : (
        <div className={clsx("relative")}>
          <ExamTable exams={pageItems} base={base} showOwner={showOwner} />
          <Pager page={page} total={shown.length} size={PAGE} noun="examen" onChange={setPage} />
        </div>
      )}
    </div>
  );
}
