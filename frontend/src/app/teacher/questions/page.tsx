"use client";

import { Plus, Sparkles } from "lucide-react";
import { useState } from "react";
import { AIGenerate } from "@/components/ai-generate";
import { AppShell } from "@/components/app-shell";
import { QuestionEditor } from "@/components/question-editor";
import { Badge, Button, EmptyState, Field, Loading, Notice, PageHeader, Pager, Select } from "@/components/ui";
import { useAIReady } from "@/lib/ai";
import { api, ApiError } from "@/lib/api";
import { TYPE_LABELS, useInvalidate, useQuestions, type Question, type QuestionFilters, type QuestionType } from "@/lib/exams";

function Bank() {
  const [filters, setFilters] = useState<QuestionFilters>({ q: "", type: "", scope: "all", page: 1 });
  const [editing, setEditing] = useState<Question | "new" | "ai" | null>(null);
  const aiReady = useAIReady();
  const [flash, setFlash] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const list = useQuestions(filters);
  const invalidate = useInvalidate();

  async function remove(q: Question) {
    if (!window.confirm(`Supprimer la question « ${q.stem.slice(0, 60)} » ?`)) return;
    try {
      const r = await api<{ result: string }>(`/questions/${q.id}`, { method: "DELETE" });
      setFlash({ tone: "success", text: r.result === "archived" ? "Question archivée : elle reste dans les examens qui l'utilisent." : "Question supprimée." });
      await invalidate("questions");
    } catch (e) {
      setFlash({ tone: "error", text: e instanceof ApiError ? e.message : "Suppression impossible." });
    }
  }

  if (editing === "ai") {
    return (
      <AIGenerate
        onClose={() => setEditing(null)}
        onDone={(r) => {
          const n = r.created.length;
          const parts = [n ? `${n} question${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""} en brouillon : relisez-les avant de les utiliser.` : "Aucune question n'a été retenue."];
          if (r.rejected.length) parts.push(`Écartées : ${r.rejected.join(" ")}`);
          setFlash({ tone: n ? "success" : "error", text: parts.join(" ") });
          setFilters((f) => ({ ...f, page: 1 }));
          setEditing(null);
        }}
      />
    );
  }

  if (editing) {
    return (
      <section className="max-w-3xl">
        <h2 className="mb-5">{editing === "new" ? "Nouvelle question" : "Modifier la question"}</h2>
        <QuestionEditor
          question={editing === "new" ? undefined : editing}
          onCancel={() => setEditing(null)}
          onDone={async () => {
            setFlash({ tone: "success", text: editing === "new" ? "Question créée." : "Question enregistrée." });
            setEditing(null);
            await invalidate("questions");
          }}
        />
      </section>
    );
  }

  const set = (patch: Partial<QuestionFilters>) => setFilters((f) => ({ ...f, page: 1, ...patch }));
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end gap-4">
        <Field label="Rechercher" type="search" value={filters.q} onChange={(e) => set({ q: e.target.value })} className="min-w-60 flex-1" />
        <Select label="Type" value={filters.type} onChange={(e) => set({ type: e.target.value as QuestionType | "" })}>
          <option value="">Tous</option>
          {Object.entries(TYPE_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
        <Select label="Provenance" value={filters.scope} onChange={(e) => set({ scope: e.target.value as QuestionFilters["scope"] })}>
          <option value="all">Toutes</option>
          <option value="mine">Mes questions</option>
          <option value="shared">Partagées par mes collègues</option>
        </Select>
        <Button onClick={() => setEditing("new")}>
          <Plus className="size-4" /> Nouvelle question
        </Button>
        {aiReady && (
          <Button variant="secondary" onClick={() => setEditing("ai")}>
            <Sparkles className="size-4" /> Générer avec l&apos;IA
          </Button>
        )}
      </div>
      {flash && <div className="mb-4"><Notice tone={flash.tone}>{flash.text}</Notice></div>}
      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <Notice tone="error">{list.error.message}</Notice>
      ) : list.data.items.length === 0 ? (
        <EmptyState title={filters.q || filters.type ? "Aucune question ne correspond à ces filtres." : "Votre banque de questions est vide."}>
          Créez des questions réutilisables : vous les assemblerez ensuite en examens.
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-seyes-soft border-y border-seyes">
            {list.data.items.map((q) => (
              <li key={q.id} className="flex flex-wrap items-start gap-4 py-4">
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-ink-deep">{q.stem}</p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-graphite">
                    <Badge tone="ink">{q.type_label}</Badge>
                    <span>{q.default_points} pt</span>
                    {q.shared && <Badge>Partagée</Badge>}
                    {q.status === "draft" && <Badge tone="attention">Brouillon</Badge>}
                    {!q.editable && <span>par {q.owner_name}</span>}
                    {q.used_in_exams > 0 && <span>utilisée dans {q.used_in_exams} examen{q.used_in_exams > 1 ? "s" : ""}</span>}
                    {q.tags.map((t) => <span key={t}>#{t}</span>)}
                  </p>
                </div>
                {q.editable && (
                  <div className="flex gap-2">
                    <Button variant="secondary" onClick={() => setEditing(q)}>Modifier</Button>
                    <Button variant="danger" onClick={() => remove(q)}>Supprimer</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <Pager page={filters.page} total={list.data.total} size={list.data.page_size} noun="question" onChange={(page) => setFilters((f) => ({ ...f, page }))} />
        </>
      )}
    </>
  );
}

export default function QuestionsPage() {
  return (
    <AppShell area="teacher">
      <PageHeader title="Banque de questions" description="Vos questions, et celles que vos collègues ont choisi de partager." />
      <Bank />
    </AppShell>
  );
}
