"use client";

import { AppShell } from "@/components/app-shell";
import { EmptyState, PageHeader } from "@/components/ui";
import { useMe } from "@/lib/session";

export default function StudentHome() {
  const me = useMe().data;
  return (
    <AppShell area="student">
      <PageHeader title={me ? `Bonjour ${me.user.first_name}` : "Mes examens"} description="Vos examens à venir, en cours et vos résultats publiés." />
      <EmptyState title="Aucun examen ne vous est attribué pour le moment.">
        Quand un enseignant publiera un examen pour vous ou votre classe, il apparaîtra ici avec ses dates et sa durée.
      </EmptyState>
    </AppShell>
  );
}
