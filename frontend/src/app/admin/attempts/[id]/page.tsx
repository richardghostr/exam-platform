"use client";

import { AppShell } from "@/components/app-shell";
import { AttemptReview } from "@/components/attempt-review";
import { WithRouteId } from "@/components/route-id";

export default function AdminAttemptPage() {
  return (
    <AppShell area="admin">
      <WithRouteId render={(id) => <AttemptReview id={id} base="/admin" />} />
    </AppShell>
  );
}
