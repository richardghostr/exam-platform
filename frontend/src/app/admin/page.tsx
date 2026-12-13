"use client";

import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { EmptyState, FigureRow, Loading, Notice, PageHeader } from "@/components/ui";
import { useExams } from "@/lib/exams";
import { useOrgStats } from "@/lib/org";
import { useMe } from "@/lib/session";

function ExamFigures() {
  const exams = useExams();
  if (exams.isPending) return <Loading />;
  if (exams.isError) return <Notice tone="error">{exams.error.message}</Notice>;
  const list = exams.data;
  const sum = (f: (e: (typeof list)[number]) => number) => list.reduce((n, e) => n + f(e), 0);
  return (
    <section aria-labelledby="examens">
      <h2 id="examens" className="mb-3">Examens</h2>
      <FigureRow value={list.filter((e) => e.phase === "open").length} label="ouverts en ce moment" />
      <FigureRow value={list.filter((e) => e.phase === "scheduled").length} label="programmés" />
      <FigureRow value={sum((e) => e.submitted)} label="copies remises (examens non archivés)" />
      <FigureRow value={sum((e) => e.pending_reviews)} label="réponses en attente de correction" tone={sum((e) => e.pending_reviews) ? "attention" : undefined} />
      <Link href="/admin/exams" className="mt-4 inline-block font-semibold text-ink hover:underline">
        Voir tous les examens
      </Link>
    </section>
  );
}

function Overview() {
  const stats = useOrgStats();
  if (stats.isPending) return <Loading />;
  if (stats.isError) return <Notice tone="error">{stats.error.message}</Notice>;
  const { members, active_members_30d, new_members_30d } = stats.data;
  const total = members.org_admin + members.teacher + members.student;

  if (total <= 1) {
    return (
      <EmptyState title="Votre établissement ne compte encore que vous.">
        <p>
          Ajoutez vos enseignants et vos étudiants : ils recevront un e-mail pour activer leur compte.{" "}
          <Link href="/admin/members" className="font-semibold text-ink hover:underline">
            Ajouter des membres
          </Link>
        </p>
      </EmptyState>
    );
  }

  return (
    <div className="grid gap-10 md:grid-cols-2">
      <section aria-labelledby="effectifs">
        <h2 id="effectifs" className="mb-3">Effectifs</h2>
        <FigureRow value={members.student} label="étudiants actifs" />
        <FigureRow value={members.teacher} label="enseignants actifs" />
        <FigureRow value={members.org_admin} label="administrateurs" />
        <Link href="/admin/members" className="mt-4 inline-block font-semibold text-ink hover:underline">
          Gérer les membres
        </Link>
      </section>
      <section aria-labelledby="activite">
        <h2 id="activite" className="mb-3">Activité sur 30 jours</h2>
        <FigureRow value={active_members_30d} label="membres connectés au moins une fois" />
        <FigureRow value={new_members_30d} label="nouveaux membres" />
      </section>
      <ExamFigures />
    </div>
  );
}

export default function AdminHome() {
  const me = useMe().data;
  return (
    <AppShell area="admin">
      <PageHeader title={me?.active_organization?.name ?? "Administration"} description="Vue d'ensemble de votre établissement." />
      <Overview />
    </AppShell>
  );
}
