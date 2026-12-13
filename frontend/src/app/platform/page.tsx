"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button, EmptyState, Field, Loading, Notice, PageHeader } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/org";

type Organization = {
  id: string;
  name: string;
  slug: string;
  status: string;
  created_at: string;
  member_counts: { org_admin: number; teacher: number; student: number };
};

type NewOrganization = { name: string; slug: string; admin_email: string; admin_first_name: string; admin_last_name: string };

const slugify = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

function CreateOrganization({ onDone }: { onDone: (name: string) => void }) {
  const qc = useQueryClient();
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const create = useMutation({
    mutationFn: (body: NewOrganization) => api<Organization>("/platform/organizations", { method: "POST", body }),
    onSuccess: (org) => {
      qc.invalidateQueries({ queryKey: ["platform"] });
      onDone(org.name);
    },
  });
  const errors = create.error instanceof ApiError ? create.error.fieldErrors() : {};
  const general = create.error && Object.keys(errors).length === 0 ? create.error.message : null;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const f = new FormData(event.currentTarget);
    create.mutate({
      name: String(f.get("name")),
      slug,
      admin_email: String(f.get("admin_email")),
      admin_first_name: String(f.get("admin_first_name")),
      admin_last_name: String(f.get("admin_last_name")),
    });
  }

  return (
    <form onSubmit={onSubmit} className="mb-10 rounded-sheet border border-seyes bg-white p-6">
      <h2 className="mb-1">Nouvel établissement</h2>
      <p className="mb-5 text-sm text-graphite">Son premier administrateur reçoit une invitation par e-mail.</p>
      {general && <div className="mb-4"><Notice tone="error">{general}</Notice></div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nom de l'établissement" name="name" required error={errors.name}
          onChange={(e) => { if (!slugTouched) setSlug(slugify(e.target.value)); }} />
        <Field label="Identifiant" name="slug" required value={slug} error={errors.slug}
          hint="Lettres minuscules, chiffres et tirets." onChange={(e) => { setSlugTouched(true); setSlug(e.target.value); }} />
        <Field label="Prénom de l'administrateur" name="admin_first_name" required error={errors.admin_first_name} />
        <Field label="Nom de l'administrateur" name="admin_last_name" required error={errors.admin_last_name} />
        <Field label="E-mail de l'administrateur" name="admin_email" type="email" required error={errors.admin_email} className="sm:col-span-2" />
      </div>
      <Button type="submit" pending={create.isPending} className="mt-6">Créer l&apos;établissement</Button>
    </form>
  );
}

function Organizations() {
  const orgs = useQuery({ queryKey: ["platform", "organizations"], queryFn: () => api<Organization[]>("/platform/organizations") });
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  return (
    <>
      <PageHeader
        title="Établissements"
        description="Administration de la plateforme. Vous ne voyez ici aucune copie ni donnée d'examen."
        actions={!creating && <Button onClick={() => { setCreating(true); setCreated(null); }}><Building2 className="size-4" /> Nouvel établissement</Button>}
      />
      {created && <div className="mb-6"><Notice tone="success">« {created} » a été créé et son administrateur invité.</Notice></div>}
      {creating && <CreateOrganization onDone={(name) => { setCreating(false); setCreated(name); }} />}
      {orgs.isPending ? (
        <Loading />
      ) : orgs.isError ? (
        <Notice tone="error">{orgs.error.message}</Notice>
      ) : orgs.data.length === 0 ? (
        <EmptyState title="Aucun établissement pour l'instant." />
      ) : (
        <div className="overflow-x-auto rounded-sheet border border-seyes bg-white px-5">
          <table className="w-full min-w-[40rem] text-left">
            <caption className="sr-only">Établissements</caption>
            <thead>
              <tr className="border-b border-seyes text-sm text-graphite">
                <th scope="col" className="py-3 pr-4 font-semibold">Établissement</th>
                <th scope="col" className="py-3 pr-4 text-right font-semibold">Étudiants</th>
                <th scope="col" className="py-3 pr-4 text-right font-semibold">Enseignants</th>
                <th scope="col" className="py-3 pr-4 text-right font-semibold">Admins</th>
                <th scope="col" className="py-3 font-semibold">Créé le</th>
              </tr>
            </thead>
            <tbody>
              {orgs.data.map((o) => (
                <tr key={o.id} className="border-b border-seyes-soft last:border-b-0">
                  <td className="py-3 pr-4">
                    <span className="font-semibold">{o.name}</span>
                    <span className="block text-sm text-graphite">{o.slug}{o.status !== "active" && " (suspendu)"}</span>
                  </td>
                  <td className="figure py-3 pr-4 text-right">{o.member_counts.student}</td>
                  <td className="figure py-3 pr-4 text-right">{o.member_counts.teacher}</td>
                  <td className="figure py-3 pr-4 text-right">{o.member_counts.org_admin}</td>
                  <td className="py-3 text-sm text-graphite">{formatDateTime(o.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export default function PlatformPage() {
  return (
    <AppShell area="platform">
      <Organizations />
    </AppShell>
  );
}
