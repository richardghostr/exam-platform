import { Suspense } from "react";
import { SetPasswordForm } from "@/components/set-password-form";
import { SheetLayout } from "@/components/sheet-layout";

export const metadata = { title: "Activer mon compte" };

export default function InvitationPage() {
  return (
    <SheetLayout title="Activer mon compte" intro="Choisissez le mot de passe de votre compte ExamSafe.">
      <Suspense>
        <SetPasswordForm endpoint="/auth/invitation/accept" submitLabel="Activer mon compte" doneMessage="Compte activé. Vous pouvez vous connecter." />
      </Suspense>
    </SheetLayout>
  );
}
