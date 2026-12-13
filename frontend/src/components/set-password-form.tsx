"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";

/** Choix d'un mot de passe à partir d'un lien à usage unique (réinitialisation ou invitation). */
export function SetPasswordForm({ endpoint, submitLabel, doneMessage }: { endpoint: string; submitLabel: string; doneMessage: string }) {
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);

  if (!token) {
    return <Notice tone="error">Ce lien est incomplet. Ouvrez à nouveau le lien reçu par e-mail.</Notice>;
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setFieldError(undefined);
    if (form.get("password") !== form.get("confirm")) {
      setFieldError("Les deux mots de passe ne correspondent pas.");
      return;
    }
    setPending(true);
    try {
      await api(endpoint, { method: "POST", body: { token, password: form.get("password") } });
      setDone(true);
    } catch (e) {
      if (e instanceof ApiError && e.code === "weak_password") setFieldError(e.problem.problems?.join(" ") ?? e.message);
      else setError(e instanceof Error ? e.message : "Opération impossible.");
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <div className="flex flex-col gap-5">
        <Notice tone="success">{doneMessage}</Notice>
        <Link href="/login" className="font-semibold text-ink hover:underline">
          Se connecter
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Nouveau mot de passe" name="password" type="password" autoComplete="new-password" required minLength={10}
        hint="Au moins 10 caractères. Une phrase courte est plus facile à retenir." error={fieldError} />
      <Field label="Confirmation" name="confirm" type="password" autoComplete="new-password" required />
      <Button type="submit" pending={pending}>
        {submitLabel}
      </Button>
    </form>
  );
}
