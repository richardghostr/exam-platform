"use client";

import { useRouter } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { ExamSettingsForm } from "@/components/exam-settings-form";
import { PageHeader } from "@/components/ui";

export default function NewExamPage() {
  const router = useRouter();
  return (
    <AppShell area="teacher">
      <PageHeader title="Nouvel examen" description="Commencez par les dates et la durée ; vous ajouterez ensuite les questions et les classes." />
      <ExamSettingsForm onSaved={(e) => router.push(`/teacher/exams/${e.id}?tab=content`)} />
    </AppShell>
  );
}
