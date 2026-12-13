"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button, Field, Notice, PageHeader } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { useMe } from "@/lib/session";

function ChangePassword() {
  const [status, setStatus] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setStatus(null);
    if (form.get("new_password") !== form.get("confirm")) {
      setStatus({ tone: "error", text: "Les deux nouveaux mots de passe ne correspondent pas." });
      return;
    }
    setPending(true);
    try {
      await api("/auth/password/change", {
        method: "POST",
        body: { current_password: form.get("current_password"), new_password: form.get("new_password") },
      });
      formEl.reset();
      setStatus({ tone: "success", text: "Mot de passe modifié. Vos autres appareils ont été déconnectés." });
    } catch (e) {
      const text = e instanceof ApiError && e.problem.problems ? e.problem.problems.join(" ") : e instanceof Error ? e.message : "Modification impossible.";
      setStatus({ tone: "error", text });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex max-w-md flex-col gap-5">
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      <Field label="Mot de passe actuel" name="current_password" type="password" autoComplete="current-password" required />
      <Field label="Nouveau mot de passe" name="new_password" type="password" autoComplete="new-password" minLength={10} required hint="Au moins 10 caractères." />
      <Field label="Confirmation" name="confirm" type="password" autoComplete="new-password" required />
      <Button type="submit" pending={pending} className="self-start">
        Modifier le mot de passe
      </Button>
    </form>
  );
}

export default function AccountPage() {
  const me = useMe().data;
  return (
    <AppShell area="account">
      <PageHeader title="Mon compte" description={me ? `Connecté en tant que ${me.user.full_name} (${me.user.email}).` : undefined} />
      <section aria-labelledby="pwd">
        <h2 id="pwd" className="mb-5">
          Mot de passe
        </h2>
        <ChangePassword />
      </section>
    </AppShell>
  );
}
