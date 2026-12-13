import { AppShell } from "@/components/app-shell";
import { EmptyState, PageHeader } from "@/components/ui";

export default function NoOrganizationPage() {
  return (
    <AppShell area="account">
      <PageHeader title="Aucun établissement" />
      <EmptyState title="Votre compte n'est rattaché à aucun établissement actif.">
        Contactez l&apos;administration de votre établissement pour qu&apos;elle vous ajoute.
      </EmptyState>
    </AppShell>
  );
}
