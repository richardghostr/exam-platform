"use client";

import { AppShell } from "@/components/app-shell";
import { MonitoringBoard } from "@/components/monitoring-board";
import { PageHeader } from "@/components/ui";

export default function TeacherMonitoringPage() {
  return (
    <AppShell area="teacher">
      <PageHeader title="Surveillance" description="Vos examens en cours et les signaux qui attendent votre décision." />
      <MonitoringBoard base="/teacher/exams" />
    </AppShell>
  );
}
