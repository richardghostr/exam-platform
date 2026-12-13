"use client";

import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { TYPE_LABELS, points, useQuestions, type ExamDetail, type QuestionType } from "@/lib/exams";
import { Badge, Button, Field, Notice, Select } from "./ui";

type Item = { question_id: string; type: QuestionType; stem: string; points: number; mcq_mode: "all_or_nothing" | "partial" };
type Section = { title: string; items: Item[] };

/** Composition de l'examen : parties, questions issues de la banque, barème. Modifiable tant que l'examen est un brouillon. */
export function ExamContentEditor({ exam, onSaved }: { exam: ExamDetail; onSaved: (e: ExamDetail) => void }) {
  const [sections, setSections] = useState<Section[]>(() =>
    exam.sections.length ? exam.sections.map((s) => ({ title: s.title, items: s.items.map((i) => ({ ...i })) })) : [{ title: "", items: [] }],
  );
  const [target, setTarget] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const editable = exam.editable_content;
  const used = new Set(sections.flatMap((s) => s.items.map((i) => i.question_id)));
  const total = sections.reduce((n, s) => n + s.items.reduce((m, i) => m + i.points, 0), 0);

  const update = (fn: (s: Section[]) => Section[]) => {
    setDirty(true);
    setSections((prev) => fn(structuredClone(prev)));
  };

  function move(si: number, ii: number, delta: number) {
    update((s) => {
      const items = s[si].items;
      const j = ii + delta;
      if (j < 0 || j >= items.length) return s;
      [items[ii], items[j]] = [items[j], items[ii]];
      return s;
    });
  }

  async function save() {
    setError(null);
    setPending(true);
    try {
      const out = await api<ExamDetail>(`/exams/${exam.id}/content`, {
        method: "PUT",
        body: { sections: sections.map((s) => ({ title: s.title, items: s.items.map(({ question_id, points, mcq_mode }) => ({ question_id, points, mcq_mode })) })) },
      });
      setDirty(false);
      onSaved(out);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Enregistrement impossible.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-10 xl:grid-cols-[1fr_24rem]">
      <div>
        {!editable && <div className="mb-4"><Notice>L&apos;examen est publié : son contenu est figé. Dupliquez-le pour en préparer une variante.</Notice></div>}
        {sections.map((s, si) => (
          <section key={si} className="mb-8" aria-label={`Partie ${si + 1}`}>
            <div className="mb-3 flex items-end gap-3">
              <Field label={`Partie ${si + 1}`} placeholder="Titre facultatif" value={s.title} disabled={!editable}
                onChange={(e) => update((x) => { x[si].title = e.target.value; return x; })} className="flex-1" />
              {editable && sections.length > 1 && (
                <Button variant="quiet" onClick={() => update((x) => x.filter((_, j) => j !== si))} disabled={s.items.length > 0} title={s.items.length ? "Retirez d'abord ses questions" : undefined}>
                  Supprimer la partie
                </Button>
              )}
            </div>
            {s.items.length === 0 ? (
              <p className="border border-dashed border-seyes px-4 py-6 text-graphite">Aucune question dans cette partie.</p>
            ) : (
              <ol className="divide-y divide-seyes-soft border-y border-seyes">
                {s.items.map((it, ii) => (
                  <li key={it.question_id} className="flex flex-wrap items-center gap-3 py-3">
                    <span className="figure w-6 text-right text-graphite">{ii + 1}.</span>
                    <div className="min-w-0 flex-1">
                      <p className="line-clamp-2">{it.stem}</p>
                      <Badge tone="ink">{TYPE_LABELS[it.type]}</Badge>
                    </div>
                    {it.type === "multiple_choice" && (
                      <select aria-label="Notation du choix multiple" value={it.mcq_mode} disabled={!editable}
                        onChange={(e) => update((x) => { x[si].items[ii].mcq_mode = e.target.value as Item["mcq_mode"]; return x; })}
                        className="min-h-9 rounded-control border border-seyes bg-white px-2 text-sm">
                        <option value="all_or_nothing">Tout ou rien</option>
                        <option value="partial">Points partiels</option>
                      </select>
                    )}
                    <label className="flex items-center gap-2 text-sm">
                      <input type="number" min={0.25} step={0.25} value={it.points} disabled={!editable} aria-label="Points"
                        onChange={(e) => update((x) => { x[si].items[ii].points = Number(e.target.value); return x; })}
                        className="figure min-h-9 w-20 rounded-control border border-seyes bg-white px-2 text-right" />
                      pts
                    </label>
                    {editable && (
                      <span className="flex">
                        <IconButton label="Monter" onClick={() => move(si, ii, -1)} disabled={ii === 0}><ArrowUp className="size-4" /></IconButton>
                        <IconButton label="Descendre" onClick={() => move(si, ii, 1)} disabled={ii === s.items.length - 1}><ArrowDown className="size-4" /></IconButton>
                        <IconButton label="Retirer" onClick={() => update((x) => { x[si].items.splice(ii, 1); return x; })}><Trash2 className="size-4" /></IconButton>
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        ))}
        <p className="mb-4 text-graphite">
          Total : <span className="figure text-ink-deep">{points(total)}</span> point{total >= 2 ? "s" : ""}, {used.size} question{used.size > 1 ? "s" : ""}.
        </p>
        {error && <div className="mb-4"><Notice tone="error">{error}</Notice></div>}
        {editable && (
          <div className="flex flex-wrap gap-3">
            <Button onClick={save} pending={pending} disabled={!dirty}>Enregistrer le contenu</Button>
            {sections.length < 20 && (
              <Button variant="secondary" onClick={() => { update((x) => [...x, { title: "", items: [] }]); setTarget(sections.length); }}>
                <Plus className="size-4" /> Ajouter une partie
              </Button>
            )}
            {dirty && <span className="self-center text-sm text-margin">Modifications non enregistrées</span>}
          </div>
        )}
      </div>
      {editable && (
        <QuestionPicker
          used={used}
          sections={sections.length}
          target={Math.min(target, sections.length - 1)}
          onTarget={setTarget}
          onPick={(q) => update((x) => { x[Math.min(target, x.length - 1)].items.push(q); return x; })}
        />
      )}
    </div>
  );
}

function IconButton({ label, children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button type="button" {...props} className="rounded p-2 text-graphite hover:text-ink disabled:opacity-30">
      {children}
      <span className="sr-only">{label}</span>
    </button>
  );
}

function QuestionPicker({ used, sections, target, onTarget, onPick }: { used: Set<string>; sections: number; target: number; onTarget: (i: number) => void; onPick: (i: Item) => void }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const list = useQuestions({ q, scope: "all", page, type: "" });
  return (
    <aside aria-label="Ajouter des questions" className="flex flex-col gap-3 xl:sticky xl:top-6 xl:self-start">
      <h3>Ajouter depuis la banque</h3>
      {sections > 1 && (
        <Select label="Dans la partie" value={target} onChange={(e) => onTarget(Number(e.target.value))}>
          {Array.from({ length: sections }, (_, i) => <option key={i} value={i}>Partie {i + 1}</option>)}
        </Select>
      )}
      <Field label="Rechercher une question" type="search" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      {list.isError && <Notice tone="error">{list.error.message}</Notice>}
      <ul className="flex max-h-112 flex-col gap-1 overflow-y-auto">
        {list.data?.items.filter((x) => x.status !== "archived").map((x) => (
          <li key={x.id}>
            <button type="button" disabled={used.has(x.id)}
              onClick={() => onPick({ question_id: x.id, type: x.type, stem: x.stem, points: x.default_points, mcq_mode: "all_or_nothing" })}
              className="w-full rounded-control border border-seyes-soft bg-white px-3 py-2 text-left hover:border-ink disabled:opacity-50">
              <span className="line-clamp-2 text-sm">{x.stem}</span>
              <span className="text-xs text-graphite">{x.type_label} · {x.default_points} pt{used.has(x.id) ? " · déjà ajoutée" : ""}</span>
            </button>
          </li>
        ))}
      </ul>
      {list.data && list.data.total > list.data.page_size && (
        <div className="flex gap-2">
          <Button variant="quiet" disabled={page <= 1} onClick={() => setPage(page - 1)}>Précédentes</Button>
          <Button variant="quiet" disabled={page * list.data.page_size >= list.data.total} onClick={() => setPage(page + 1)}>Suivantes</Button>
        </div>
      )}
      {list.data?.total === 0 && <p className="text-sm text-graphite">Aucune question. Créez-en dans la banque de questions.</p>}
    </aside>
  );
}
