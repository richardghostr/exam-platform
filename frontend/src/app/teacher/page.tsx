"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { ExamTable } from "@/components/exam-table";
import { ButtonLink, EmptyState, FigureRow, Loading, Notice, PageHeader, Select } from "@/components/ui";
import { useExams } from "@/lib/exams";
import { useMe } from "@/lib/session";

function Overview() {
  const [status, setStatus] = useState("");
  const exams = useExams(status || undefined);
  if (exams.isPending) return <Loading />;
  if (exams.isError) return <Notice tone="error">{exams.error.message}</Notice>;
  const all = exams.data;
  const toGrade = all.reduce((n, e) => n + e.pending_reviews, 0);
  const open = all.filter((e) => e.phase === "open").length;
  const toPublish = all.filter((e) => e.phase === "closed" && !e.results_published && e.submitted > 0).length;

  return (
    <div className="grid gap-10 lg:grid-cols-[1fr_16rem]">
      <section aria-labelledby="examens">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
          <h2 id="examens">Mes examens</h2>
          <Select label="Afficher" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">En cours (hors archives)</option>
            <option value="draft">Brouillons</option>
            <option value="published">Publiés</option>
            <option value="closed">Fermés</option>
            <option value="archived">Archivés</option>
          </Select>
        </div>
        {all.length === 0 ? (
          <EmptyState title={status ? "Aucun examen dans cette catégorie." : "Vous n'avez pas encore d'examen."}>
            Commencez par <Link href="/teacher/questions" className="text-ink underline">rédiger quelques questions</Link>, puis créez un examen.
          </EmptyState>
        ) : (
          <ExamTable exams={all} base="/teacher/exams" />
        )}
      </section>
      <section aria-labelledby="a-faire">
        <h2 id="a-faire" className="mb-3">À faire</h2>
        <FigureRow value={toGrade} label={toGrade > 1 ? "réponses à corriger" : "réponse à corriger"} tone={toGrade ? "attention" : undefined} />
        <FigureRow value={toPublish} label="résultats à publier" tone={toPublish ? "attention" : undefined} />
        <FigureRow value={open} label={open > 1 ? "examens ouverts" : "examen ouvert"} />
      </section>
    </div>
  );
}

export default function TeacherHome() {
  const me = useMe().data;
  return (
    <AppShell area="teacher">
      <PageHeader
        title={me ? `Bonjour ${me.user.first_name}` : "Espace enseignant"}
        description="Préparez, surveillez et corrigez vos évaluations."
        actions={
          <ButtonLink href="/teacher/exams/new">
            <Plus className="size-4" /> Nouvel examen
          </ButtonLink>
        }
      />
      <Overview />
    </AppShell>
  );
}
