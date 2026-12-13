"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Badge, Button, ButtonLink, EmptyState, Loading, Notice, PageHeader } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { ATTEMPT_STATUS_LABEL, useStudentExams, type AttemptView, type StudentExam } from "@/lib/exams";
import { formatDateTime } from "@/lib/org";
import { useMe } from "@/lib/session";

const PHASE: Record<StudentExam["phase"], { label: string; tone: "ink" | "done" | "neutral" }> = {
  scheduled: { label: "À venir", tone: "ink" },
  open: { label: "Ouvert", tone: "done" },
  closed: { label: "Fermé", tone: "neutral" },
};

function ExamCard({ exam }: { exam: StudentExam }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function start() {
    if (!window.confirm(`Commencer « ${exam.title} » ? Vous aurez ${exam.duration_minutes} minutes, et le chronomètre ne s'arrête pas si vous quittez la page.`)) return;
    setPending(true);
    setError(null);
    try {
      const a = await api<AttemptView>(`/student/exams/${exam.id}/attempts`, { method: "POST" });
      router.push(`/student/attempts/${a.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Impossible de commencer l'examen.");
      setPending(false);
    }
  }

  const left = exam.max_attempts - exam.attempts_used;
  return (
    <li className="rounded-sheet border border-seyes bg-white p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3>{exam.title}</h3>
          <p className="mt-1 text-sm text-graphite">
            {exam.subject_name && `${exam.subject_name} · `}
            {exam.question_count} questions · {exam.duration_minutes} min
          </p>
        </div>
        <Badge tone={PHASE[exam.phase].tone}>{PHASE[exam.phase].label}</Badge>
      </div>
      <p className="mt-3 text-sm text-graphite">
        Du {formatDateTime(exam.opens_at)} au {formatDateTime(exam.closes_at)}
        {exam.max_attempts > 1 && ` · ${left} tentative${left > 1 ? "s" : ""} restante${left > 1 ? "s" : ""}`}
      </p>
      {exam.results.length > 0 && (
        <ul className="mt-3 flex flex-col gap-1 border-t border-seyes-soft pt-3 text-sm">
          {exam.results.map((r) => (
            <li key={r.attempt_id} className="flex flex-wrap items-center gap-2">
              <span>Tentative {r.number} remise le {formatDateTime(r.submitted_at)} :</span>
              {r.result_available ? (
                <ButtonLink href={`/student/attempts/${r.attempt_id}/result`} variant="secondary">Voir mon résultat</ButtonLink>
              ) : (
                <span className="text-graphite">{r.status === "voided" ? ATTEMPT_STATUS_LABEL.voided : "en attente de correction et de publication"}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      <div className="mt-4">
        {exam.in_progress_attempt_id ? (
          <ButtonLink href={`/student/attempts/${exam.in_progress_attempt_id}`}>Reprendre l&apos;examen</ButtonLink>
        ) : exam.can_start ? (
          <Button onClick={start} pending={pending}>{exam.attempts_used ? "Nouvelle tentative" : "Commencer l'examen"}</Button>
        ) : exam.phase === "scheduled" ? (
          <p className="text-sm text-graphite">Ouverture le {formatDateTime(exam.opens_at)}.</p>
        ) : null}
      </div>
    </li>
  );
}

function Exams() {
  const exams = useStudentExams();
  if (exams.isPending) return <Loading />;
  if (exams.isError) return <Notice tone="error">{exams.error.message}</Notice>;
  if (exams.data.length === 0) {
    return (
      <EmptyState title="Aucun examen ne vous est attribué pour le moment.">
        Quand un enseignant publiera un examen pour vous ou votre classe, il apparaîtra ici avec ses dates et sa durée.
      </EmptyState>
    );
  }
  const order = { open: 0, scheduled: 1, closed: 2 } as const;
  const sorted = [...exams.data].sort((a, b) => order[a.phase] - order[b.phase]);
  return <ul className="grid gap-4 lg:grid-cols-2">{sorted.map((e) => <ExamCard key={e.id} exam={e} />)}</ul>;
}

export default function StudentHome() {
  const me = useMe().data;
  return (
    <AppShell area="student">
      <PageHeader title={me ? `Bonjour ${me.user.first_name}` : "Mes examens"} description="Vos examens à venir, en cours et vos résultats publiés." />
      <Exams />
    </AppShell>
  );
}
