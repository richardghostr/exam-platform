"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import clsx from "clsx";
import { Archive, Users } from "lucide-react";
import { Badge, Button, EmptyState, Field, Notice, PageHeader, SearchField, Select, Skeleton, useConfirm } from "@/components/ui";
import { plural } from "@/lib/format";
import { api, ApiError } from "@/lib/api";
import { useClasses, useClassMembers, useInvalidate, useSubjects, type SchoolClass } from "@/lib/exams";
import { useMembers } from "@/lib/org";

function currentYear(): string {
  const d = new Date();
  const start = d.getMonth() >= 7 ? d.getFullYear() : d.getFullYear() - 1; // l'année scolaire commence en août
  return `${start}-${start + 1}`;
}

function errorText(e: unknown) {
  return e instanceof ApiError ? (Object.values(e.fieldErrors())[0] ?? e.message) : "Action impossible.";
}

function Classes() {
  const classes = useClasses();
  const invalidate = useInvalidate();
  const [selected, setSelected] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [year, setYear] = useState(currentYear);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [filter, setFilter] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const c = await api<SchoolClass>("/classes", { method: "POST", body: { name: name.trim(), academic_year: year } });
      setName("");
      await invalidate("classes");
      setSelected(c.id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  if (classes.isPending) return <Skeleton lines={6} label="Chargement des classes…" />;
  if (classes.isError) return <Notice tone="error" title="Impossible de charger les classes.">{classes.error.message}</Notice>;
  const current = classes.data.find((c) => c.id === selected) ?? null;
  const needle = filter.trim().toLowerCase();
  const shown = classes.data.filter((c) => !needle || `${c.name} ${c.academic_year}`.toLowerCase().includes(needle));

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[22rem_1fr]">
      <div className="flex flex-col gap-6">
        <section aria-labelledby="liste-classes" className="rounded-sheet border border-seyes bg-white">
          <div className="border-b border-seyes-soft px-4 pt-4 pb-3">
            <h2 id="liste-classes" className="mb-3">
              Classes <span className="figure text-base font-normal text-graphite">{classes.data.length}</span>
            </h2>
            {classes.data.length > 6 && <SearchField label="Filtrer les classes" placeholder="Filtrer par nom ou année" value={filter} onChange={(e) => setFilter(e.target.value)} />}
          </div>
          {classes.data.length === 0 ? (
            <p className="px-4 py-5 text-graphite">Aucune classe pour le moment. Créez la première ci-dessous.</p>
          ) : shown.length === 0 ? (
            <p className="px-4 py-5 text-graphite">Aucune classe ne correspond à « {filter} ».</p>
          ) : (
            <ul className="max-h-[26rem] overflow-y-auto p-2">
              {shown.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.id)}
                    aria-current={c.id === selected || undefined}
                    className={clsx(
                      "flex w-full items-baseline justify-between gap-3 rounded-control px-3 py-2 text-left",
                      c.id === selected ? "bg-seyes-soft font-semibold text-ink shadow-[inset_3px_0_0_var(--color-ink)]" : "hover:bg-paper",
                    )}
                  >
                    <span className="min-w-0 truncate">{c.name}</span>
                    <span className="shrink-0 text-sm font-normal text-graphite">{c.academic_year} · {plural(c.student_count, "élève")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <form onSubmit={create} aria-labelledby="nouvelle-classe" className="flex flex-col gap-3 rounded-sheet border border-seyes bg-white p-4">
          <h3 id="nouvelle-classe">Nouvelle classe</h3>
          <Field label="Nom" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Terminale B" />
          <Field label="Année scolaire" value={year} onChange={(e) => setYear(e.target.value)} required pattern="\d{4}-\d{4}" hint="Par exemple 2026-2027" />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" pending={pending}>Créer la classe</Button>
        </form>
      </div>
      <section aria-label="Membres de la classe" className="rounded-sheet border border-seyes bg-white p-5 sm:p-6">
        {current ? <ClassDetail key={current.id} klass={current} onArchived={() => setSelected(null)} /> : (
          <EmptyState icon={Users} title="Sélectionnez une classe" compact>
            Ajoutez-y ses étudiants et ses enseignants : un examen attribué à la classe leur sera proposé.
          </EmptyState>
        )}
      </section>
    </div>
  );
}

function ClassDetail({ klass, onArchived }: { klass: SchoolClass; onArchived: () => void }) {
  const members = useClassMembers(klass.id);
  const invalidate = useInvalidate();
  const [role, setRole] = useState<"student" | "teacher">("student");
  const [q, setQ] = useState("");
  const candidates = useMembers({ role, status: "active", q, page: 1 });
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const inClass = new Set(members.data?.map((m) => m.user_id));
  const [ask, confirmation] = useConfirm();

  async function run(fn: () => Promise<unknown>, success: string) {
    setMessage(null);
    try {
      await fn();
      setMessage({ tone: "success", text: success });
      await invalidate("classes");
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2>{klass.name} <span className="text-base font-normal text-graphite">{klass.academic_year}</span></h2>
        <Button
          variant="secondary"
          onClick={async () => {
            const ok = await ask({
              title: `Archiver la classe ${klass.name} ?`,
              body: "Elle ne pourra plus recevoir d'examen. Les examens passés, les copies et les notes sont conservés.",
              confirm: "Archiver la classe",
              tone: "danger",
            });
            if (ok) await run(() => api(`/classes/${klass.id}/archive`, { method: "POST" }), "Classe archivée.").then(onArchived);
          }}
        >
          <Archive className="size-4" aria-hidden /> Archiver
        </Button>
      </div>
      {confirmation}
      {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {members.isPending ? <Skeleton lines={4} /> : members.isError ? <Notice tone="error">{members.error.message}</Notice> : members.data.length === 0 ? (
        <p className="mb-6 text-graphite">Cette classe est vide : ajoutez ses étudiants et son enseignant ci-dessous.</p>
      ) : (
        <ul className="mb-8 divide-y divide-seyes-soft border-y border-seyes">
          {members.data.map((m) => (
            <li key={m.user_id} className="flex items-center gap-3 py-2">
              <span className="flex-1">
                {m.last_name.toUpperCase()} {m.first_name} <span className="text-sm text-graphite">{m.email}</span>
              </span>
              <Badge tone={m.role === "teacher" ? "ink" : "neutral"}>{m.role === "teacher" ? "Enseignant" : "Étudiant"}</Badge>
              <Button variant="quiet" onClick={() => run(() => api(`/classes/${klass.id}/members/${m.user_id}`, { method: "DELETE" }), "Membre retiré de la classe.")}>
                Retirer
              </Button>
            </li>
          ))}
        </ul>
      )}
      <h3 className="mb-3 border-t border-seyes-soft pt-5">Ajouter à la classe</h3>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Select label="Rôle" value={role} onChange={(e) => setRole(e.target.value as "student" | "teacher")}>
          <option value="student">Étudiants</option>
          <option value="teacher">Enseignants</option>
        </Select>
        <Field label="Rechercher un membre" type="search" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-60 flex-1" />
      </div>
      {candidates.isError && <Notice tone="error">{candidates.error.message}</Notice>}
      <ul className="flex max-h-[22rem] flex-col gap-1 overflow-y-auto">
        {candidates.data?.items.filter((m) => !inClass.has(m.user_id)).map((m) => (
          <li key={m.user_id} className="flex items-center gap-3 rounded-control border border-seyes-soft bg-white px-3 py-1.5">
            <span className="flex-1">{m.last_name.toUpperCase()} {m.first_name} <span className="text-sm text-graphite">{m.email}</span></span>
            <Button variant="secondary" onClick={() => run(() => api(`/classes/${klass.id}/members`, { method: "POST", body: { user_ids: [m.user_id], role } }), `${m.first_name} ${m.last_name} ajouté(e) à la classe.`)}>
              Ajouter
            </Button>
          </li>
        ))}
        {candidates.data && candidates.data.items.every((m) => inClass.has(m.user_id)) && (
          <li className="text-sm text-graphite">Aucun autre membre ne correspond. Les nouveaux comptes se créent dans « Membres ».</li>
        )}
      </ul>
    </>
  );
}

function Subjects() {
  const subjects = useSubjects();
  const invalidate = useInvalidate();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/subjects", { method: "POST", body: { name: name.trim(), code: code.trim() || null } });
      setName("");
      setCode("");
      await invalidate("subjects");
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <section aria-labelledby="matieres" className="mt-10 rounded-sheet border border-seyes bg-white p-5 sm:p-6">
      <h2 id="matieres" className="mb-3">Matières</h2>
      <p className="mb-3 flex flex-wrap gap-2">
        {subjects.data?.length ? subjects.data.map((s) => <Badge key={s.id} tone="ink">{s.name}{s.code ? ` (${s.code})` : ""}</Badge>) : <span className="text-graphite">Aucune matière.</span>}
      </p>
      <form onSubmit={create} className="flex flex-wrap items-end gap-3">
        <Field label="Matière" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} />
        <Field label="Code (facultatif)" value={code} onChange={(e) => setCode(e.target.value)} maxLength={30} />
        <Button type="submit" variant="secondary">Ajouter la matière</Button>
      </form>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
    </section>
  );
}

export default function AdminClassesPage() {
  return (
    <AppShell area="admin">
      <PageHeader title="Classes et matières" description="Organisez les étudiants en classes : c'est à une classe qu'un enseignant attribue un examen." />
      <Classes />
      <Subjects />
    </AppShell>
  );
}
