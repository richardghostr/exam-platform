"use client";

import { AppShell } from "@/components/app-shell";
import { ExamManager } from "@/components/exam-manager";
import { WithRouteId } from "@/components/route-id";

export default function AdminExamPage() {
  return (
    <AppShell area="admin">
      <WithRouteId render={(id) => <ExamManager id={id} base="/admin" />} />
    </AppShell>
  );
}
