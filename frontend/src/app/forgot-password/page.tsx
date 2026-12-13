"use client";

import Link from "next/link";
import { useState } from "react";
import { SheetLayout } from "@/components/sheet-layout";
import { Button, Field, Notice } from "@/components/ui";
import { api } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      await api("/auth/password/forgot", { method: "POST", body: { email: new FormData(event.currentTarget).get("email") } });
      setSent(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Envoi impossible.");
    } finally {
      setPending(false);
    }
  }

  return (
    <SheetLayout title="Mot de passe oublié" intro="Indiquez votre adresse : vous recevrez un lien pour choisir un nouveau mot de passe.">
      {sent ? (
        <div className="flex flex-col gap-5">
          <Notice tone="success">Si un compte existe pour cette adresse, un e-mail vient d&apos;être envoyé. Le lien est valable une heure.</Notice>
          <Link href="/login" className="text-sm text-ink hover:underline">
            Retour à la connexion
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-5">
          {error && <Notice tone="error">{error}</Notice>}
          <Field label="Adresse e-mail" name="email" type="email" autoComplete="email" required autoFocus />
          <Button type="submit" pending={pending}>
            Envoyer le lien
          </Button>
          <Link href="/login" className="text-sm text-ink hover:underline">
            Retour à la connexion
          </Link>
        </form>
      )}
    </SheetLayout>
  );
}
