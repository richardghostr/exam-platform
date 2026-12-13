"use client";

import { Ban, RotateCcw, UserCog, UserPlus } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { AppShell } from "@/components/app-shell";
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  Field,
  Menu,
  Notice,
  PageHeader,
  Pager,
  SearchField,
  Segmented,
  Select,
  Skeleton,
  useConfirm,
  type MenuItem,
} from "@/components/ui";
import { ApiError } from "@/lib/api";
import { formatRelative } from "@/lib/format";
import { type Member, type MemberFilters, useAddMember, useMembers, useUpdateMember } from "@/lib/org";
import { ROLE_LABEL, useMe, type Role } from "@/lib/session";
import { useNow } from "@/lib/use-now";

const ROLES: Role[] = ["student", "teacher", "org_admin"];
const PAGE_SIZE = 25;

function AddMemberDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: (email: string) => void }) {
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
    add.mutate(body, { onSuccess: () => { add.reset(); onDone(body.email); } });
  }

  return (
    <Dialog
      open={open}
      onClose={() => { add.reset(); onClose(); }}
      title="Ajouter un membre"
      description="La personne reçoit un e-mail pour choisir son mot de passe. Le lien reste valable 7 jours."
    >
      <form id="add-member" onSubmit={onSubmit} aria-label="Ajouter un membre" className="flex flex-col gap-4">
        {generalError && <Notice tone="error">{generalError}</Notice>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Prénom" name="first_name" required autoComplete="off" error={fieldErrors.first_name} />
          <Field label="Nom" name="last_name" required autoComplete="off" error={fieldErrors.last_name} />
        </div>
        <Field label="Adresse e-mail" name="email" type="email" required autoComplete="off" error={fieldErrors.email} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Select label="Rôle" name="role" defaultValue="student">
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
          <Field label="Numéro d'étudiant" hint="Facultatif" name="student_number" autoComplete="off" />
        </div>
        <div className="mt-2 flex flex-wrap justify-end gap-3 border-t border-seyes-soft pt-4">
          <Button variant="secondary" onClick={() => { add.reset(); onClose(); }}>Annuler</Button>
          <Button type="submit" pending={add.isPending}>Ajouter et envoyer l&apos;invitation</Button>
        </div>
      </form>
    </Dialog>
  );
}

function Initials({ m }: { m: Member }) {
  return (
    <span aria-hidden className="inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-seyes-soft text-sm font-semibold text-ink">
      {(m.first_name[0] ?? "").toUpperCase()}{(m.last_name[0] ?? "").toUpperCase()}
    </span>
  );
}

function AccountState({ m, now }: { m: Member; now: number }) {
  return (
    <div className="flex flex-col items-start gap-1">
      {m.status === "disabled" ? (
        <Badge tone="attention" dot>Désactivé</Badge>
      ) : m.invitation_pending ? (
        <Badge tone="warning" dot>Invitation en attente</Badge>
      ) : (
        <Badge tone="done" dot>Actif</Badge>
      )}
      <span className="text-sm text-graphite">
        {m.last_login_at ? `Connecté ${formatRelative(m.last_login_at, now)}` : "Jamais connecté"}
      </span>
    </div>
  );
}

/** Actions d'un membre : rôle, désactivation (confirmée), réactivation. On ne peut pas agir sur soi-même. */
function MemberActions({ m, isSelf }: { m: Member; isSelf: boolean }) {
  const update = useUpdateMember();
  const [ask, confirmation] = useConfirm();
  const name = `${m.first_name} ${m.last_name}`;
  if (isSelf) return <span className="text-sm text-graphite">Vous</span>;

  const items: MenuItem[] = ROLES.filter((r) => r !== m.role).map((r) => ({
    label: `Passer ${ROLE_LABEL[r].toLowerCase()}`,
    icon: UserCog,
    onSelect: () => update.mutate({ id: m.membership_id, role: r }),
  }));
  if (m.status === "disabled") {
    items.push({ label: "Réactiver le compte", icon: RotateCcw, onSelect: () => update.mutate({ id: m.membership_id, status: "active" }) });
  } else {
    items.push({
      label: "Désactiver le compte",
      icon: Ban,
      tone: "danger",
      onSelect: async () => {
        const ok = await ask({
          title: `Désactiver le compte de ${name} ?`,
          body: "La personne ne pourra plus se connecter. Ses copies, notes et examens sont conservés, et vous pourrez réactiver le compte à tout moment.",
          confirm: "Désactiver",
          tone: "danger",
        });
        if (ok) update.mutate({ id: m.membership_id, status: "disabled" });
      },
    });
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <Menu label={`Actions pour ${name}`} items={items} />
      {update.error && <span className="text-sm text-margin" role="alert">{update.error.message}</span>}
      {confirmation}
    </div>
  );
}

function MembersPageBody() {
  const me = useMe().data;
  const now = useNow();
  const [filters, setFilters] = useState<MemberFilters>({ q: "", role: "", status: "", page: 1 });
  const deferredQ = useDeferredValue(filters.q);
  const members = useMembers({ ...filters, q: deferredQ });
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState<string | null>(null);
  const set = (patch: Partial<MemberFilters>) => setFilters((f) => ({ ...f, ...patch, page: patch.page ?? 1 }));

  return (
    <>
      <PageHeader
        title="Membres"
        description="Enseignants, étudiants et administrateurs de votre établissement."
        actions={<Button onClick={() => { setAdding(true); setAdded(null); }}><UserPlus className="size-4" aria-hidden /> Ajouter un membre</Button>}
      />
      <AddMemberDialog open={adding} onClose={() => setAdding(false)} onDone={(email) => { setAdding(false); setAdded(email); }} />
      {added && <div className="mb-6"><Notice tone="success">Invitation envoyée à {added}.</Notice></div>}

      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <Segmented<Role | "">
          label="Rôle"
          value={filters.role ?? ""}
          onChange={(role) => set({ role })}
          options={[{ id: "", label: "Tous" }, { id: "student", label: "Étudiants" }, { id: "teacher", label: "Enseignants" }, { id: "org_admin", label: "Administrateurs" }]}
        />
        <div className="grid gap-3 sm:grid-cols-[1fr_13rem] lg:w-[36rem]">
          <SearchField label="Rechercher" placeholder="Nom, e-mail ou numéro d'étudiant" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
          <Select label="Statut du compte" hideLabel value={filters.status} onChange={(e) => set({ status: e.target.value as MemberFilters["status"] })}>
            <option value="">Tous les comptes</option>
            <option value="active">Actifs</option>
            <option value="disabled">Désactivés</option>
          </Select>
        </div>
      </div>

      {members.isPending ? (
        <div className="rounded-sheet border border-seyes bg-white p-5"><Skeleton lines={8} label="Chargement des membres…" /></div>
      ) : members.isError ? (
        <Notice tone="error" title="Impossible de charger les membres.">{members.error.message}</Notice>
      ) : members.data.items.length === 0 ? (
        <EmptyState title="Aucun membre ne correspond à ces critères.">
          {filters.q ? "Vérifiez l'orthographe ou cherchez par adresse e-mail." : "Changez de filtre, ou ajoutez un membre."}
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-seyes-soft rounded-sheet border border-seyes bg-white md:hidden" aria-label="Membres de l'établissement">
            {members.data.items.map((m) => (
              <li key={m.membership_id} className="flex items-start gap-3 px-4 py-4">
                <Initials m={m} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink-deep">{m.last_name} {m.first_name}</p>
                  <p className="text-sm break-all text-graphite">{m.email}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Badge tone="ink">{ROLE_LABEL[m.role]}</Badge>
                    <AccountState m={m} now={now} />
                  </div>
                </div>
                <MemberActions m={m} isSelf={m.user_id === me?.user.id} />
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-sheet border border-seyes bg-white md:block">
            <table className="w-full min-w-[44rem] text-left">
              <caption className="sr-only">Membres de l&apos;établissement</caption>
              <thead>
                <tr className="border-b border-seyes text-sm text-graphite">
                  <th scope="col" className="py-3 pr-4 pl-5 font-semibold">Membre</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Rôle</th>
                  <th scope="col" className="py-3 pr-4 font-semibold">Compte</th>
                  <th scope="col" className="py-3 pr-5 text-right font-semibold"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-seyes-soft">
                {members.data.items.map((m) => (
                  <tr key={m.membership_id} className="align-middle hover:bg-paper">
                    <td className="py-3 pr-4 pl-5">
                      <div className="flex items-center gap-3">
                        <Initials m={m} />
                        <div className="min-w-0">
                          <p className="font-semibold text-ink-deep">{m.last_name} {m.first_name}</p>
                          <p className="text-sm break-all text-graphite">
                            {m.email}
                            {m.student_number && <> · n° {m.student_number}</>}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3 pr-4"><Badge tone="ink">{ROLE_LABEL[m.role]}</Badge></td>
                    <td className="py-3 pr-4"><AccountState m={m} now={now} /></td>
                    <td className="py-3 pr-5 text-right"><MemberActions m={m} isSelf={m.user_id === me?.user.id} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={filters.page} total={members.data.total} size={PAGE_SIZE} noun="membre" onChange={(page) => set({ page })} />
        </>
      )}
    </>
  );
}

export default function MembersPage() {
  return (
    <AppShell area="admin">
      <MembersPageBody />
    </AppShell>
  );
}
