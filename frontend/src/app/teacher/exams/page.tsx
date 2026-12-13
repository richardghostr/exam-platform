"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { ExamBrowser } from "@/components/exam-table";
import { ButtonLink, PageHeader } from "@/components/ui";

export default function TeacherExamsPage() {
  return (
    <AppShell area="teacher">
      <PageHeader
        title="Mes examens"
        description="Brouillons, examens programmés, ouverts, fermés et archivés."
        actions={
          <ButtonLink href="/teacher/exams/new">
            <Plus className="size-4" /> Nouvel examen
          </ButtonLink>
        }
      />
      <ExamBrowser
        base="/teacher/exams"
        empty={
          <>
            Commencez par <Link href="/teacher/questions" className="font-semibold text-ink underline">rédiger quelques questions</Link>, puis créez un examen.
          </>
        }
      />
    </AppShell>
  );
}
