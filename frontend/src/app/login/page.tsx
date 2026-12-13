"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { SheetLayout } from "@/components/sheet-layout";
import { Button, Field, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { homeFor, type Me } from "@/lib/session";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);
    try {
      const me = await api<Me>("/auth/login", {
        method: "POST",
        body: { email: form.get("email"), password: form.get("password") },
      });
      qc.setQueryData(["me"], me);
      const next = params.get("next");
      // Redirection interne uniquement (pas de redirection ouverte vers un site tiers).
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : homeFor(me));
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
        const minutes = Math.ceil((e.problem.retry_after ?? 60) / 60);
        setError(`Trop de tentatives. Réessayez dans ${minutes} minute${minutes > 1 ? "s" : ""}.`);
      } else {
        setError(e instanceof Error ? e.message : "Connexion impossible.");
      }
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate={false}>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Adresse e-mail" name="email" type="email" autoComplete="username" required autoFocus />
      <Field label="Mot de passe" name="password" type="password" autoComplete="current-password" required />
      <Button type="submit" pending={pending} className="mt-1">
        Se connecter
      </Button>
      <Link href="/forgot-password" className="text-sm text-ink hover:underline">
        Mot de passe oublié ?
      </Link>
    </form>
  );
}

export default function LoginPage() {
  return (
    <SheetLayout title="Connexion" intro="Accédez à vos examens, copies et résultats.">
      <Suspense>
        <LoginForm />
      </Suspense>
    </SheetLayout>
  );
}
