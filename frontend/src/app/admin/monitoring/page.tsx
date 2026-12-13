"use client";

import { AppShell } from "@/components/app-shell";
import { MonitoringBoard } from "@/components/monitoring-board";
import { PageHeader } from "@/components/ui";

export default function AdminMonitoringPage() {
  return (
    <AppShell area="admin">
      <PageHeader title="Surveillance" description="Examens en cours dans l'établissement et signaux qui attendent une décision humaine." />
      <MonitoringBoard base="/admin/exams" />
    </AppShell>
  );
}
