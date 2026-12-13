"use client";

import { BookOpenCheck } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { StudentExamCard } from "@/components/student-exams";
import { Button, EmptyState, Notice, PageHeader, Skeleton } from "@/components/ui";
import { useStudentExams, type StudentExam } from "@/lib/exams";
import { plural } from "@/lib/format";
import { useMe } from "@/lib/session";
import { useNow } from "@/lib/use-now";

const DONE_PAGE = 6;

/** Dernière remise de l'étudiant (ou fermeture de l'examen) : les plus récents d'abord. */
const lastActivity = (e: StudentExam) => e.results.reduce((m, r) => (r.submitted_at && r.submitted_at > m ? r.submitted_at : m), e.closes_at < new Date().toISOString() ? e.closes_at : "");

function Group({ id, title, hint, exams, now, limit }: { id: string; title: string; hint?: string; exams: StudentExam[]; now: number; limit?: number }) {
  const [all, setAll] = useState(false);
  if (exams.length === 0) return null;
  const shown = limit && !all ? exams.slice(0, limit) : exams;
  return (
    <section aria-labelledby={id}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={id}>
          {title} <span className="figure font-sans text-base font-normal text-graphite">{exams.length}</span>
        </h2>
        {hint && <p className="text-sm text-graphite">{hint}</p>}
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {shown.map((e) => (
          <StudentExamCard key={e.id} exam={e} now={now} />
        ))}
      </ul>
      {shown.length < exams.length && (
        <div className="mt-3">
          <Button variant="quiet" onClick={() => setAll(true)}>
            Afficher les {plural(exams.length - shown.length, "autre examen", "autres examens")}
          </Button>
        </div>
      )}
    </section>
  );
}

function Exams() {
  const exams = useStudentExams();
  const now = useNow();
  if (exams.isPending) return <Skeleton lines={6} label="Chargement de vos examens…" />;
  if (exams.isError) return <Notice tone="error" title="Impossible de charger vos examens.">{exams.error.message} Rechargez la page dans un instant.</Notice>;
  if (exams.data.length === 0) {
    return (
      <EmptyState icon={BookOpenCheck} title="Aucun examen ne vous est attribué pour le moment.">
        Quand un enseignant publiera un examen pour vous ou votre classe, il apparaîtra ici avec ses dates et sa durée.
      </EmptyState>
    );
  }
  const byClose = (a: StudentExam, b: StudentExam) => a.closes_at.localeCompare(b.closes_at);
  const live = exams.data.filter((e) => e.in_progress_attempt_id);
  const todo = exams.data.filter((e) => !e.in_progress_attempt_id && e.can_start).sort(byClose);
  const soon = exams.data.filter((e) => e.phase === "scheduled").sort((a, b) => a.opens_at.localeCompare(b.opens_at));
  const done = exams.data
    .filter((e) => !e.in_progress_attempt_id && !e.can_start && e.phase !== "scheduled")
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));

  return (
    <div className="flex flex-col gap-10">
      {live.length + todo.length === 0 && (
        <p className="rounded-sheet border border-seyes bg-white px-5 py-4 text-ink-deep">
          Rien à passer pour l&apos;instant.{soon.length > 0 && ` Prochain examen : « ${soon[0].title} ».`}
        </p>
      )}
      <Group id="en-cours" title="En cours" hint="Le chronomètre tourne : reprenez où vous en étiez." exams={live} now={now} />
      <Group id="a-faire" title="À passer maintenant" hint="Ouverts, triés par heure de fermeture." exams={todo} now={now} />
      <Group id="a-venir" title="À venir" exams={soon} now={now} limit={DONE_PAGE} />
      <Group id="termines" title="Terminés" hint="Les résultats apparaissent quand votre enseignant les publie." exams={done} now={now} limit={DONE_PAGE} />
    </div>
  );
}

export default function StudentHome() {
  const me = useMe().data;
  return (
    <AppShell area="student">
      <PageHeader title={me ? `Bonjour ${me.user.first_name}` : "Mes examens"} description="Vos examens à passer, à venir, et vos résultats publiés." />
      <Exams />
    </AppShell>
  );
}
