"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Badge, Button, EmptyState, Field, Loading, Notice, PageHeader, Select } from "@/components/ui";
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

  if (classes.isPending) return <Loading />;
  if (classes.isError) return <Notice tone="error">{classes.error.message}</Notice>;
  const current = classes.data.find((c) => c.id === selected) ?? null;

  return (
    <div className="grid gap-10 lg:grid-cols-[20rem_1fr]">
      <section aria-labelledby="liste-classes">
        <h2 id="liste-classes" className="mb-3">Classes</h2>
        {classes.data.length === 0 ? (
          <p className="mb-4 text-graphite">Aucune classe pour le moment.</p>
        ) : (
          <ul className="mb-6 flex flex-col gap-1">
            {classes.data.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setSelected(c.id)}
                  aria-current={c.id === selected || undefined}
                  className={`w-full rounded-control px-3 py-2 text-left ${c.id === selected ? "bg-white font-semibold text-ink shadow-[inset_3px_0_0_var(--color-ink)]" : "hover:bg-white/70"}`}
                >
                  {c.name} <span className="text-sm font-normal text-graphite">{c.academic_year} · {c.student_count} élève{c.student_count > 1 ? "s" : ""}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={create} className="flex flex-col gap-3 border-t border-seyes pt-4">
          <h3>Nouvelle classe</h3>
          <Field label="Nom" value={name} onChange={(e) => setName(e.target.value)} required maxLength={120} placeholder="Terminale B" />
          <Field label="Année scolaire" value={year} onChange={(e) => setYear(e.target.value)} required pattern="\d{4}-\d{4}" hint="Par exemple 2026-2027" />
          {error && <Notice tone="error">{error}</Notice>}
          <Button type="submit" pending={pending}>Créer la classe</Button>
        </form>
      </section>
      <section aria-label="Membres de la classe">
        {current ? <ClassDetail key={current.id} klass={current} onArchived={() => setSelected(null)} /> : (
          <EmptyState title="Sélectionnez une classe">Ajoutez-y ses étudiants et ses enseignants : un examen attribué à la classe leur sera proposé.</EmptyState>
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
          variant="danger"
          onClick={() => window.confirm(`Archiver la classe ${klass.name} ? Elle ne pourra plus recevoir d'examen ; l'historique est conservé.`) &&
            run(() => api(`/classes/${klass.id}/archive`, { method: "POST" }), "Classe archivée.").then(onArchived)}
        >
          Archiver
        </Button>
      </div>
      {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {members.isPending ? <Loading /> : members.isError ? <Notice tone="error">{members.error.message}</Notice> : members.data.length === 0 ? (
        <p className="mb-6 text-graphite">Cette classe est vide.</p>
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
      <h3 className="mb-3">Ajouter à la classe</h3>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Select label="Rôle" value={role} onChange={(e) => setRole(e.target.value as "student" | "teacher")}>
          <option value="student">Étudiants</option>
          <option value="teacher">Enseignants</option>
        </Select>
        <Field label="Rechercher un membre" type="search" value={q} onChange={(e) => setQ(e.target.value)} className="min-w-60 flex-1" />
      </div>
      {candidates.isError && <Notice tone="error">{candidates.error.message}</Notice>}
      <ul className="flex flex-col gap-1">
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
    <section aria-labelledby="matieres" className="mt-12 border-t border-seyes pt-8">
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
