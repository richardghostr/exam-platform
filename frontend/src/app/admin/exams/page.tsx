"use client";

import { AppShell } from "@/components/app-shell";
import { ExamBrowser } from "@/components/exam-table";
import { PageHeader } from "@/components/ui";

export default function AdminExamsPage() {
  return (
    <AppShell area="admin">
      <PageHeader title="Examens" description="Tous les examens de l'établissement, quel que soit l'enseignant." />
      <ExamBrowser base="/admin/exams" showOwner empty="Les examens créés par les enseignants de l'établissement apparaîtront ici." />
    </AppShell>
  );
}
