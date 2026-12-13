"use client";

import { AppShell } from "@/components/app-shell";
import { EmptyState, FigureRow, Loading, Notice, PageHeader } from "@/components/ui";
import { useOrgStats } from "@/lib/org";
import { useMe } from "@/lib/session";

function Overview() {
  const stats = useOrgStats();
  if (stats.isPending) return <Loading />;
  if (stats.isError) return <Notice tone="error">{stats.error.message}</Notice>;
  return (
    <div className="grid gap-10 md:grid-cols-[1fr_18rem]">
      <section aria-labelledby="examens">
        <h2 id="examens" className="mb-4">Mes examens</h2>
        <EmptyState title="Vous n'avez pas encore d'examen.">
          Vos examens, les copies à corriger et les résultats à publier s&apos;afficheront ici.
        </EmptyState>
      </section>
      <section aria-labelledby="etab">
        <h2 id="etab" className="mb-3">Établissement</h2>
        <FigureRow value={stats.data.members.student} label="étudiants" />
        <FigureRow value={stats.data.members.teacher} label="enseignants" />
      </section>
    </div>
  );
}

export default function TeacherHome() {
  const me = useMe().data;
  return (
    <AppShell area="teacher">
      <PageHeader title={me ? `Bonjour ${me.user.first_name}` : "Espace enseignant"} description="Préparez, surveillez et corrigez vos évaluations." />
      <Overview />
    </AppShell>
  );
}
