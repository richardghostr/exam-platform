"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { AnswerView } from "@/components/answer-view";
import { AppShell } from "@/components/app-shell";
import { WithRouteId } from "@/components/route-id";
import { Badge, Loading, Notice, PageHeader } from "@/components/ui";
import { api } from "@/lib/api";
import { TYPE_LABELS, points, type Result } from "@/lib/exams";
import { formatDateTime } from "@/lib/org";

function ResultView({ id }: { id: string }) {
  const result = useQuery({ queryKey: ["student", "result", id], queryFn: () => api<Result>(`/student/attempts/${id}/result`) });
  if (result.isPending) return <Loading />;
  if (result.isError) return <Notice tone="error">{result.error.message}</Notice>;
  const r = result.data;
  // Numérotation continue d'une partie à l'autre.
  const starts = r.sections.map((_, i) => r.sections.slice(0, i).reduce((acc, x) => acc + x.items.length, 0));

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/student" className="text-ink hover:underline">← Mes examens</Link>
      </p>
      <PageHeader
        title={r.exam_title}
        description={`Copie remise le ${formatDateTime(r.submitted_at)}`}
        actions={
          r.score_points !== null && (
            <div className="text-right">
              <p className="figure text-4xl text-ink">
                {points(r.score_points)} <span className="text-xl text-graphite">/ {points(r.max_points)}</span>
              </p>
              <p className="mt-1 flex items-center justify-end gap-2">
                <span className="figure text-graphite">{points(r.score_pct)} %</span>
                {r.passed !== null && <Badge tone={r.passed ? "done" : "attention"}>{r.passed ? "Réussi" : "Non atteint"}</Badge>}
              </p>
            </div>
          )
        }
      />
      {r.teacher_comment && (
        <section aria-labelledby="appreciation" className="mb-8 max-w-3xl border-l-[3px] border-margin bg-white px-5 py-4">
          <h2 id="appreciation" className="mb-1 text-base">Appréciation de l&apos;enseignant</h2>
          <p className="whitespace-pre-wrap">{r.teacher_comment}</p>
        </section>
      )}
      {r.sections.length === 0 && <Notice>Votre enseignant a choisi de ne pas afficher le détail des questions.</Notice>}
      {r.sections.map((s, si) => (
        <section key={si} className="mb-10 max-w-3xl">
          {s.title && <h2 className="mb-4">{s.title}</h2>}
          <ol className="flex flex-col gap-5">
            {s.items.map((it, ii) => {
              const n = starts[si] + ii + 1;
              const full = it.awarded !== null && it.awarded >= it.points;
              return (
                <li key={it.question_id} className="rounded-sheet border border-seyes bg-white p-5">
                  <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-graphite">Question {n} · {TYPE_LABELS[it.type]}</p>
                      <p className="mt-1 whitespace-pre-wrap text-ink-deep">{it.stem}</p>
                    </div>
                    {it.awarded !== null && (
                      <span className={`figure text-lg ${full ? "text-valid" : it.awarded === 0 ? "text-margin" : "text-ink"}`}>
                        {points(it.awarded)} / {points(it.points)}
                      </span>
                    )}
                  </div>
                  <AnswerView type={it.type} options={it.options} response={it.response} correctIds={it.correct_option_ids} />
                  {(it.accepted_answers || it.expected_value !== null || it.explanation || it.feedback) && (
                    <div className="mt-3 flex flex-col gap-1 text-sm">
                      {it.accepted_answers && <p className="text-graphite">Réponse attendue : {it.accepted_answers.join(" ou ")}</p>}
                      {it.expected_value !== null && <p className="text-graphite">Valeur attendue : {it.expected_value}</p>}
                      {it.explanation && <p className="text-graphite">{it.explanation}</p>}
                      {it.feedback && <p className="mt-1 border-l-[3px] border-margin pl-3 whitespace-pre-wrap text-ink-deep">{it.feedback}</p>}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </>
  );
}

export default function StudentResultPage() {
  return (
    <AppShell area="student">
      <WithRouteId render={(id) => <ResultView id={id} />} />
    </AppShell>
  );
}
