"use client";

import clsx from "clsx";
import { ChevronRight, Library, Plus, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { AIGenerate } from "@/components/ai-generate";
import { AppShell } from "@/components/app-shell";
import { QuestionEditor } from "@/components/question-editor";
import { QuestionPreview } from "@/components/question-preview";
import { Badge, Breadcrumbs, Button, EmptyState, Menu, Notice, PageHeader, Pager, SearchField, Segmented, Select, Skeleton, useConfirm, type MenuItem } from "@/components/ui";
import { plural } from "@/lib/format";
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
  const [ask, confirmation] = useConfirm();
  const [open, setOpen] = useState<string | null>(null);

  async function remove(q: Question) {
    const ok = await ask({
      title: "Supprimer cette question ?",
      body: q.used_in_exams
        ? `Elle est utilisée dans ${q.used_in_exams > 1 ? `${q.used_in_exams} examens` : "un examen"} : elle sera archivée, et ces examens la gardent telle quelle.`
        : "Elle disparaît de votre banque. Cette action est définitive.",
      confirm: q.used_in_exams ? "Archiver la question" : "Supprimer la question",
      tone: "danger",
    });
    if (!ok) return;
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
      <section>
        <Breadcrumbs items={[{ label: "Banque de questions", onClick: () => setEditing(null) }, { label: editing === "new" ? "Nouvelle question" : "Modifier la question" }]} />
        <h2 className="mt-2 mb-5">{editing === "new" ? "Nouvelle question" : "Modifier la question"}</h2>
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
  const filtered = Boolean(filters.q || filters.type || filters.scope !== "all");
  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Segmented<NonNullable<QuestionFilters["scope"]>>
          label="Provenance"
          value={filters.scope ?? "all"}
          onChange={(scope) => set({ scope })}
          options={[{ id: "all", label: "Toutes" }, { id: "mine", label: "Mes questions" }, { id: "shared", label: "Partagées par mes collègues" }]}
        />
        <div className="flex flex-wrap gap-2">
          {aiReady && (
            <Button variant="secondary" onClick={() => setEditing("ai")}>
              <Sparkles className="size-4" aria-hidden /> Générer avec l&apos;IA
            </Button>
          )}
          <Button onClick={() => setEditing("new")}>
            <Plus className="size-4" aria-hidden /> Nouvelle question
          </Button>
        </div>
      </div>
      <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_14rem]">
        <SearchField label="Rechercher" placeholder="Rechercher dans les énoncés et les mots-clés" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        <Select label="Type de question" hideLabel value={filters.type} onChange={(e) => set({ type: e.target.value as QuestionType | "" })}>
          <option value="">Tous les types</option>
          {Object.entries(TYPE_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </Select>
      </div>
      {flash && <div className="mb-4"><Notice tone={flash.tone}>{flash.text}</Notice></div>}
      {confirmation}
      {list.isPending ? (
        <div className="rounded-sheet border border-seyes bg-white p-5"><Skeleton lines={8} label="Chargement des questions…" /></div>
      ) : list.isError ? (
        <Notice tone="error" title="Impossible de charger la banque de questions.">{list.error.message}</Notice>
      ) : list.data.items.length === 0 ? (
        <EmptyState
          icon={Library}
          title={filtered ? "Aucune question ne correspond à ces filtres." : "Votre banque de questions est vide."}
          action={!filtered && <Button onClick={() => setEditing("new")}><Plus className="size-4" aria-hidden /> Créer une question</Button>}
        >
          {filtered ? "Élargissez la recherche ou changez de provenance." : "Créez des questions réutilisables : vous les assemblerez ensuite en examens."}
        </EmptyState>
      ) : (
        <>
          <ul className="divide-y divide-seyes-soft rounded-sheet border border-seyes bg-white">
            {list.data.items.map((q) => {
              const expanded = open === q.id;
              const items: MenuItem[] = [{ label: "Supprimer", icon: Trash2, tone: "danger", onSelect: () => void remove(q) }];
              return (
                <li key={q.id} className="px-4 py-4 sm:px-5">
                  <div className="flex items-start gap-3">
                    <button
                      type="button"
                      onClick={() => setOpen(expanded ? null : q.id)}
                      aria-expanded={expanded}
                      className="-ml-1 mt-0.5 inline-flex size-8 shrink-0 items-center justify-center rounded-control text-graphite hover:bg-paper-deep"
                    >
                      <ChevronRight className={clsx("size-4 transition-transform", expanded && "rotate-90")} aria-hidden />
                      <span className="sr-only">{expanded ? "Masquer l'aperçu" : "Afficher l'aperçu"}</span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className={clsx("text-ink-deep", !expanded && "line-clamp-2")}>{q.stem}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-graphite">
                        <Badge tone="ink">{q.type_label}</Badge>
                        {q.status === "draft" && <Badge tone="warning" dot>Brouillon</Badge>}
                        {q.shared && <Badge>Partagée</Badge>}
                        <span>{plural(q.default_points, "pt", "pts")}</span>
                        {!q.editable && <span>par {q.owner_name}</span>}
                        {q.used_in_exams > 0 && <span>{q.used_in_exams > 1 ? `dans ${q.used_in_exams} examens` : "dans 1 examen"}</span>}
                        {q.tags.length > 0 && <span className="truncate">{q.tags.map((t) => `#${t}`).join(" ")}</span>}
                      </div>
                    </div>
                    {q.editable && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button variant="secondary" size="sm" onClick={() => setEditing(q)}>Modifier</Button>
                        <Menu label={`Autres actions sur la question`} items={items} />
                      </div>
                    )}
                  </div>
                  {expanded && (
                    <div className="mt-4 sm:ml-10">
                      <QuestionPreview
                        type={q.type}
                        stem={q.stem}
                        options={q.options}
                        points={q.default_points}
                        correctTrue={q.type === "true_false" ? q.options.find((o) => o.is_correct)?.text === "Vrai" : undefined}
                        showKey
                      />
                      {q.explanation && <p className="mt-3 text-sm text-graphite"><span className="font-semibold text-ink-deep">Explication : </span>{q.explanation}</p>}
                    </div>
                  )}
                </li>
              );
            })}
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
