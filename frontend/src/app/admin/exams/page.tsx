"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { ExamTable } from "@/components/exam-table";
import { EmptyState, Loading, Notice, PageHeader, Select } from "@/components/ui";
import { useExams } from "@/lib/exams";

function List() {
  const [status, setStatus] = useState("");
  const exams = useExams(status || undefined);
  return (
    <>
      <div className="mb-4">
        <Select label="Afficher" value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-xs">
          <option value="">Tous (hors archives)</option>
          <option value="draft">Brouillons</option>
          <option value="published">Publiés</option>
          <option value="closed">Fermés</option>
          <option value="archived">Archivés</option>
        </Select>
      </div>
      {exams.isPending ? (
        <Loading />
      ) : exams.isError ? (
        <Notice tone="error">{exams.error.message}</Notice>
      ) : exams.data.length === 0 ? (
        <EmptyState title="Aucun examen.">Les examens créés par les enseignants de l&apos;établissement apparaîtront ici.</EmptyState>
      ) : (
        <ExamTable exams={exams.data} base="/admin/exams" showOwner />
      )}
    </>
  );
}

export default function AdminExamsPage() {
  return (
    <AppShell area="admin">
      <PageHeader title="Examens" description="Tous les examens de l'établissement, quel que soit l'enseignant." />
      <List />
    </AppShell>
  );
}
