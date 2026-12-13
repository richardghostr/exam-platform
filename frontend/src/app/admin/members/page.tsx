"use client";

import { UserPlus } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Button, EmptyState, Field, Loading, Notice, PageHeader, Select } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { formatDateTime, type Member, type MemberFilters, useAddMember, useMembers, useUpdateMember } from "@/lib/org";
import { ROLE_LABEL, useMe, type Role } from "@/lib/session";

const ROLES: Role[] = ["student", "teacher", "org_admin"];

function AddMemberForm({ onDone }: { onDone: (email: string) => void }) {
  const add = useAddMember();
  const fieldErrors = add.error instanceof ApiError ? add.error.fieldErrors() : {};
  const generalError = add.error && Object.keys(fieldErrors).length === 0 ? add.error.message : null;

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      email: String(form.get("email")),
      first_name: String(form.get("first_name")),
      last_name: String(form.get("last_name")),
      role: form.get("role") as Role,
      student_number: String(form.get("student_number") || "") || null,
    };
    add.mutate(body, { onSuccess: () => onDone(body.email) });
  }

  return (
    <form onSubmit={onSubmit} className="mb-10 rounded-sheet border border-seyes bg-white p-6" aria-labelledby="add-title">
      <h2 id="add-title" className="mb-1">Ajouter un membre</h2>
      <p className="mb-5 text-sm text-graphite">La personne reçoit un e-mail pour choisir son mot de passe (lien valable 7 jours).</p>
      {generalError && <div className="mb-4"><Notice tone="error">{generalError}</Notice></div>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Prénom" name="first_name" required autoComplete="off" error={fieldErrors.first_name} />
        <Field label="Nom" name="last_name" required autoComplete="off" error={fieldErrors.last_name} />
        <Field label="Adresse e-mail" name="email" type="email" required autoComplete="off" error={fieldErrors.email} />
        <Select label="Rôle" name="role" defaultValue="student">
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </Select>
        <Field label="Numéro d'étudiant (facultatif)" name="student_number" autoComplete="off" />
      </div>
      <div className="mt-6 flex gap-3">
        <Button type="submit" pending={add.isPending}>Ajouter et envoyer l&apos;invitation</Button>
      </div>
    </form>
  );
}

/** Contrôles d'un membre, partagés par la vue tableau (écran large) et la vue liste (mobile). */
function useMemberControls(member: Member, isSelf: boolean) {
  const update = useUpdateMember();
  const [confirming, setConfirming] = useState(false);
  const disabled = member.status === "disabled";

  const roleSelect = (
    <>
      <label className="sr-only" htmlFor={`role-${member.membership_id}`}>Rôle de {member.first_name} {member.last_name}</label>
      <select
        id={`role-${member.membership_id}`}
        value={member.role}
        disabled={update.isPending}
        onChange={(e) => update.mutate({ id: member.membership_id, role: e.target.value as Role })}
        className="min-h-9 rounded-control border border-seyes bg-white px-2"
      >
        {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
      </select>
    </>
  );

  const status = (
    <>
      {member.invitation_pending ? (
        <span className="text-graphite">Invitation envoyée</span>
      ) : disabled ? (
        <span className="text-margin">Désactivé</span>
      ) : (
        <span className="text-valid">Actif</span>
      )}
      <span className="block text-graphite">Dernière connexion : {formatDateTime(member.last_login_at)}</span>
    </>
  );

  // On ne se désactive pas soi-même (risque de perdre l'accès) : le serveur protège aussi le dernier admin.
  const actions = isSelf ? null : disabled ? (
    <Button variant="secondary" pending={update.isPending} onClick={() => update.mutate({ id: member.membership_id, status: "active" })}>
      Réactiver
    </Button>
  ) : confirming ? (
    <span className="inline-flex flex-wrap justify-end gap-2">
      <Button variant="danger" pending={update.isPending}
        onClick={() => update.mutate({ id: member.membership_id, status: "disabled" }, { onSettled: () => setConfirming(false) })}>
        Confirmer la désactivation
      </Button>
      <Button variant="quiet" onClick={() => setConfirming(false)}>Annuler</Button>
    </span>
  ) : (
    <Button variant="quiet" onClick={() => setConfirming(true)}>Désactiver</Button>
  );

  const identity = (
    <>
      <span className="font-semibold">{member.last_name} {member.first_name}</span>
      {isSelf && <span className="ml-2 text-sm text-graphite">(vous)</span>}
      <span className="block text-sm break-all text-graphite">{member.email}</span>
      {update.error && <span className="mt-1 block text-sm text-margin" role="alert">{update.error.message}</span>}
    </>
  );

  return { roleSelect, status, actions, identity };
}

function MemberRow({ member, isSelf }: { member: Member; isSelf: boolean }) {
  const c = useMemberControls(member, isSelf);
  return (
    <tr className="border-b border-seyes-soft align-middle last:border-b-0">
      <td className="py-3 pr-4">{c.identity}</td>
      <td className="py-3 pr-4">{c.roleSelect}</td>
      <td className="py-3 pr-4 text-sm">{c.status}</td>
      <td className="py-3 text-right">{c.actions}</td>
    </tr>
  );
}

function MemberItem({ member, isSelf }: { member: Member; isSelf: boolean }) {
  const c = useMemberControls(member, isSelf);
  return (
    <li className="flex flex-col gap-3 border-b border-seyes-soft py-4 last:border-b-0">
      <div>{c.identity}</div>
      <div className="text-sm">{c.status}</div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        {c.roleSelect}
        {c.actions}
      </div>
    </li>
  );
}

function MembersTable() {
  const me = useMe().data;
  const [filters, setFilters] = useState<MemberFilters>({ q: "", role: "", status: "", page: 1 });
  const deferredQ = useDeferredValue(filters.q);
  const members = useMembers({ ...filters, q: deferredQ });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  const set = (patch: Partial<MemberFilters>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));
  const pages = members.data ? Math.max(1, Math.ceil(members.data.total / members.data.page_size)) : 1;

  return (
    <>
      <PageHeader
        title="Membres"
        description="Enseignants, étudiants et administrateurs de votre établissement."
        actions={!adding && <Button onClick={() => { setAdding(true); setAdded(null); }}><UserPlus className="size-4" /> Ajouter un membre</Button>}
      />
      {added && <div className="mb-6"><Notice tone="success">Invitation envoyée à {added}.</Notice></div>}
      {adding && <AddMemberForm onDone={(email) => { setAdding(false); setAdded(email); }} />}

      <div className="mb-5 grid gap-4 sm:grid-cols-[1fr_12rem_12rem]">
        <Field label="Rechercher" type="search" placeholder="Nom, e-mail ou numéro d'étudiant" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <Select label="Rôle" value={filters.role} onChange={(e) => set({ role: e.target.value as Role | "" })}>
          <option value="">Tous</option>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </Select>
        <Select label="Statut" value={filters.status} onChange={(e) => set({ status: e.target.value as MemberFilters["status"] })}>
          <option value="">Tous</option>
          <option value="active">Actifs</option>
          <option value="disabled">Désactivés</option>
        </Select>
      </div>

      {members.isPending ? (
        <Loading />
      ) : members.isError ? (
        <Notice tone="error">{members.error.message}</Notice>
      ) : members.data.items.length === 0 ? (
        <EmptyState title="Aucun membre ne correspond à ces critères." />
      ) : (
        <>
          <ul className="rounded-sheet border border-seyes bg-white px-4 md:hidden" aria-label="Membres de l'établissement">
            {members.data.items.map((m) => <MemberItem key={m.membership_id} member={m} isSelf={m.user_id === me?.user.id} />)}
          </ul>
          <div className="hidden overflow-x-auto rounded-sheet border border-seyes bg-white px-5 md:block">
            <table className="w-full min-w-[44rem] text-left">
              <caption className="sr-only">Membres de l&apos;établissement</caption>
              <thead>
                <tr className="border-b border-seyes text-sm text-graphite">
                  <th scope="col" className="py-3 pr-4 font-semibold">Membre</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Rôle</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Compte</th>
                  <th scope="col" className="py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {members.data.items.map((m) => <MemberRow key={m.membership_id} member={m} isSelf={m.user_id === me?.user.id} />)}
              </tbody>
            </table>
          </div>
          <nav aria-label="Pagination" className="mt-4 flex items-center justify-between text-sm text-graphite">
            <span><span className="figure">{members.data.total}</span> membre{members.data.total > 1 ? "s" : ""}</span>
            {pages > 1 && (
              <span className="flex items-center gap-2">
                <Button variant="quiet" disabled={filters.page <= 1} onClick={() => set({ page: filters.page - 1 })}>Précédent</Button>
                <span className="figure">{filters.page} / {pages}</span>
                <Button variant="quiet" disabled={filters.page >= pages} onClick={() => set({ page: filters.page + 1 })}>Suivant</Button>
              </span>
            )}
          </nav>
        </>
      )}
    </>
  );
}

export default function MembersPage() {
  return (
    <AppShell area="admin">
      <MembersTable />
    </AppShell>
  );
}
