import { Suspense } from "react";
import { SetPasswordForm } from "@/components/set-password-form";
import { SheetLayout } from "@/components/sheet-layout";

export const metadata = { title: "Nouveau mot de passe" };

export default function ResetPasswordPage() {
  return (
    <SheetLayout title="Nouveau mot de passe" intro="Vos autres appareils seront déconnectés.">
      <Suspense>
        <SetPasswordForm endpoint="/auth/password/reset" submitLabel="Enregistrer le mot de passe" doneMessage="Mot de passe enregistré. Vous pouvez vous connecter." />
      </Suspense>
    </SheetLayout>
  );
}
