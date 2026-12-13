"use client";

import { AppShell } from "@/components/app-shell";
import { ExamManager } from "@/components/exam-manager";
import { WithRouteId } from "@/components/route-id";

export default function TeacherExamPage() {
  return (
    <AppShell area="teacher">
      <WithRouteId render={(id) => <ExamManager id={id} base="/teacher" />} />
    </AppShell>
  );
}
