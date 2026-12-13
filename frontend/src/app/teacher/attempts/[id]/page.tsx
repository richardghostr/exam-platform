"use client";

import { AppShell } from "@/components/app-shell";
import { AttemptReview } from "@/components/attempt-review";
import { WithRouteId } from "@/components/route-id";

export default function TeacherAttemptPage() {
  return (
    <AppShell area="teacher">
      <WithRouteId render={(id) => <AttemptReview id={id} base="/teacher" />} />
    </AppShell>
  );
}
