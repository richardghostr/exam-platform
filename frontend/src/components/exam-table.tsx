"use client";

import Link from "next/link";
import { formatDateTime } from "@/lib/org";
import { PHASE_LABEL, points, type ExamSummary, type Phase } from "@/lib/exams";
import { Badge } from "./ui";

const PHASE_TONE: Record<Phase, "neutral" | "attention" | "done" | "ink"> = {
  draft: "neutral",
  scheduled: "ink",
  open: "done",
  closed: "neutral",
  archived: "neutral",
};

export function PhaseBadge({ phase }: { phase: Phase }) {
  return <Badge tone={PHASE_TONE[phase]}>{PHASE_LABEL[phase]}</Badge>;
}

/** Liste d'examens : chaque chiffre vient de l'API (copies remises, réponses à corriger). */
export function ExamTable({ exams, base, showOwner = false }: { exams: ExamSummary[]; base: string; showOwner?: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-left">
        <thead>
          <tr className="border-b border-seyes text-sm text-graphite">
            <th scope="col" className="py-2 pr-4 font-semibold">Examen</th>
            <th scope="col" className="py-2 pr-4 font-semibold">État</th>
            <th scope="col" className="py-2 pr-4 font-semibold">Fenêtre</th>
            <th scope="col" className="py-2 pr-4 text-right font-semibold">Copies</th>
            <th scope="col" className="py-2 text-right font-semibold">À corriger</th>
          </tr>
        </thead>
        <tbody>
          {exams.map((e) => (
            <tr key={e.id} className="border-b border-seyes-soft align-top">
              <td className="py-3 pr-4">
                <Link href={`${base}/${e.id}`} className="font-semibold text-ink hover:underline">
                  {e.title}
                </Link>
                <span className="block text-sm text-graphite">
                  {e.question_count} question{e.question_count > 1 ? "s" : ""} · {points(e.max_points)} pts · {e.duration_minutes} min
                  {showOwner && ` · ${e.owner_name}`}
                </span>
              </td>
              <td className="py-3 pr-4">
                <PhaseBadge phase={e.phase} />
                {e.results_published && <span className="mt-1 block text-sm text-valid">Résultats publiés</span>}
              </td>
              <td className="py-3 pr-4 text-sm text-graphite">
                {formatDateTime(e.opens_at)}
                <br />→ {formatDateTime(e.closes_at)}
              </td>
              <td className="figure py-3 pr-4 text-right">
                {e.submitted}/{e.assigned_students}
                {e.in_progress > 0 && <span className="block text-sm text-graphite">{e.in_progress} en cours</span>}
              </td>
              <td className={`figure py-3 text-right ${e.pending_reviews ? "text-margin" : "text-graphite"}`}>{e.pending_reviews}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
