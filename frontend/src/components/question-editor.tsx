"use client";

import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { TYPE_LABELS, useSubjects, type Question, type QuestionInput, type QuestionType } from "@/lib/exams";
import { QuestionPreview } from "./question-preview";
import { Button, Checkbox, Field, Notice, Select, Textarea } from "./ui";

const EMPTY_OPTIONS = [
  { text: "", is_correct: true },
  { text: "", is_correct: false },
];

function initial(q?: Question): QuestionInput {
  if (!q) {
    return {
      type: "single_choice", stem: "", explanation: "", default_points: 1, difficulty: 2, tags: [], subject_id: null,
      shared: false, status: "ready", options: EMPTY_OPTIONS, settings: {},
    };
  }
  return {
    type: q.type, stem: q.stem, explanation: q.explanation ?? "", default_points: q.default_points, difficulty: q.difficulty,
    tags: q.tags, subject_id: q.subject_id, shared: q.shared, status: q.status === "draft" ? "draft" : "ready",
    options: q.type === "true_false" ? [] : q.options.map((o) => ({ text: o.text, is_correct: o.is_correct })),
    settings: q.type === "true_false" ? { correct: q.options.find((o) => o.is_correct)?.text === "Vrai" } : q.settings,
  };
}

/** Création ou modification d'une question. Les règles de chaque type sont revérifiées par l'API. */
export function QuestionEditor({ question, onDone, onCancel }: { question?: Question; onDone: (q: Question) => void; onCancel: () => void }) {
  const [form, setForm] = useState<QuestionInput>(() => initial(question));
  const [tags, setTags] = useState(form.tags.join(", "));
  const [answers, setAnswers] = useState((form.settings.accepted_answers ?? []).join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const subjects = useSubjects();
  const set = <K extends keyof QuestionInput>(k: K, v: QuestionInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const setSettings = (patch: QuestionInput["settings"]) => setForm((f) => ({ ...f, settings: { ...f.settings, ...patch } }));
  const hasOptions = form.type === "single_choice" || form.type === "multiple_choice";

  function changeType(type: QuestionType) {
    setForm((f) => ({
      ...f, type,
      options: type === "single_choice" || type === "multiple_choice" ? (f.options.length ? f.options : EMPTY_OPTIONS) : [],
      settings: type === "true_false" ? { correct: true } : type === "numeric" ? { tolerance: 0 } : {},
    }));
  }

  function setOption(i: number, patch: Partial<{ text: string; is_correct: boolean }>) {
    setForm((f) => ({
      ...f,
      options: f.options.map((o, j) => {
        if (j === i) return { ...o, ...patch };
        // Choix unique : cocher une proposition décoche les autres.
        if (patch.is_correct && f.type === "single_choice") return { ...o, is_correct: false };
        return o;
      }),
    }));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    const body: QuestionInput = {
      ...form,
      explanation: form.explanation?.trim() || null,
      tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
      settings: form.type === "short_answer" ? { ...form.settings, accepted_answers: answers.split("\n").map((a) => a.trim()).filter(Boolean) } : form.settings,
    };
    try {
      const saved = await api<Question>(question ? `/questions/${question.id}` : "/questions", { method: question ? "PUT" : "POST", body });
      onDone(saved);
    } catch (err) {
      if (err instanceof ApiError) {
        const fields = Object.values(err.fieldErrors());
        setError(fields.length ? fields.join(" ") : err.message);
      } else setError("Enregistrement impossible.");
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid items-start gap-8 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <form onSubmit={submit} className="flex flex-col gap-5" aria-label={question ? "Modifier la question" : "Nouvelle question"}>
        <div className="grid gap-4 sm:grid-cols-3">
          <Select label="Type" value={form.type} onChange={(e) => changeType(e.target.value as QuestionType)} disabled={!!question?.used_in_exams}>
            {Object.entries(TYPE_LABELS).map(([v, l]) => (
              <option key={v} value={v}>{l}</option>
            ))}
          </Select>
          <Field label="Points par défaut" type="number" min={0.25} step={0.25} value={form.default_points} onChange={(e) => set("default_points", Number(e.target.value))} required />
          <Select label="Matière" value={form.subject_id ?? ""} onChange={(e) => set("subject_id", e.target.value || null)}>
            <option value="">Aucune</option>
            {subjects.data?.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </Select>
        </div>

        <Textarea label="Énoncé" value={form.stem} onChange={(e) => set("stem", e.target.value)} required rows={3} />

        {hasOptions && (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold text-ink-deep">
              Propositions <span className="font-normal text-graphite">— cochez {form.type === "single_choice" ? "la bonne réponse" : "les bonnes réponses"}</span>
            </legend>
            {form.options.map((o, i) => (
              <div key={i} className="flex items-center gap-3">
                <input
                  type={form.type === "single_choice" ? "radio" : "checkbox"}
                  name="correct"
                  checked={o.is_correct}
                  onChange={(e) => setOption(i, { is_correct: e.target.checked })}
                  aria-label={`Proposition ${i + 1} correcte`}
                  className="size-4 accent-valid"
                />
                <input
                  value={o.text}
                  onChange={(e) => setOption(i, { text: e.target.value })}
                  aria-label={`Proposition ${i + 1}`}
                  required
                  className="min-h-10 flex-1 rounded-control border border-seyes bg-white px-3 focus:border-ink"
                />
                <button
                  type="button"
                  onClick={() => set("options", form.options.filter((_, j) => j !== i))}
                  disabled={form.options.length <= 2}
                  className="rounded p-2 text-graphite hover:text-margin disabled:opacity-30"
                >
                  <Trash2 className="size-4" />
                  <span className="sr-only">Retirer la proposition {i + 1}</span>
                </button>
              </div>
            ))}
            {form.options.length < 10 && (
              <Button type="button" variant="quiet" className="self-start" onClick={() => set("options", [...form.options, { text: "", is_correct: false }])}>
                <Plus className="size-4" /> Ajouter une proposition
              </Button>
            )}
          </fieldset>
        )}

        {form.type === "true_false" && (
          <fieldset className="flex gap-6">
            <legend className="mb-1 text-sm font-semibold text-ink-deep">L&apos;affirmation est</legend>
            {[true, false].map((v) => (
              <label key={String(v)} className="flex items-center gap-2">
                <input type="radio" name="tf" checked={form.settings.correct === v} onChange={() => setSettings({ correct: v })} className="accent-ink" />
                {v ? "Vraie" : "Fausse"}
              </label>
            ))}
          </fieldset>
        )}

        {form.type === "numeric" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Valeur attendue" type="number" step="any" value={form.settings.value ?? ""} onChange={(e) => setSettings({ value: e.target.value === "" ? undefined : Number(e.target.value) })} required />
            <Field label="Tolérance (±)" type="number" step="any" min={0} value={form.settings.tolerance ?? 0} onChange={(e) => setSettings({ tolerance: Number(e.target.value) })} />
          </div>
        )}

        {form.type === "short_answer" && (
          <div className="flex flex-col gap-2">
            <Textarea label="Réponses acceptées" hint="Une par ligne. Une réponse proche (accent manquant) est signalée pour que vous tranchiez." value={answers} onChange={(e) => setAnswers(e.target.value)} rows={3} required />
            <Checkbox label="Respecter les majuscules" checked={!!form.settings.case_sensitive} onChange={(e) => setSettings({ case_sensitive: e.target.checked })} />
          </div>
        )}

        {form.type === "essay" && (
          <Textarea label="Éléments de correction (visibles des seuls correcteurs)" value={form.settings.model_answer ?? ""} onChange={(e) => setSettings({ model_answer: e.target.value })} rows={3} />
        )}

        <Textarea label="Explication (montrée avec le corrigé)" value={form.explanation ?? ""} onChange={(e) => set("explanation", e.target.value)} rows={2} />

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Mots-clés" hint="Séparés par des virgules" value={tags} onChange={(e) => setTags(e.target.value)} />
          <Select label="Difficulté" value={form.difficulty} onChange={(e) => set("difficulty", Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((d) => (
              <option key={d} value={d}>{d} / 5</option>
            ))}
          </Select>
        </div>
        <Checkbox
          label="Brouillon : à relire avant usage"
          hint={question?.origin === "ai" ? "Proposée par l'IA. Vérifiez l'énoncé, les réponses et le barème, puis décochez pour pouvoir la publier dans un examen." : "Un examen contenant un brouillon ne peut pas être publié."}
          checked={form.status === "draft"}
          onChange={(e) => set("status", e.target.checked ? "draft" : "ready")}
        />
        <Checkbox label="Partager avec les enseignants de l'établissement" hint="Ils pourront l'utiliser dans leurs examens, sans la modifier." checked={form.shared} onChange={(e) => set("shared", e.target.checked)} />

        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex gap-3">
          <Button type="submit" pending={pending}>{question ? "Enregistrer la question" : "Créer la question"}</Button>
          <Button type="button" variant="secondary" onClick={onCancel}>Annuler</Button>
        </div>
      </form>
      <aside aria-labelledby="apercu-titre" className="flex flex-col gap-3 xl:sticky xl:top-6">
        <div>
          <h2 id="apercu-titre" className="text-base">Aperçu côté étudiant</h2>
          <p className="text-sm text-graphite">Mis à jour pendant la saisie. Le repère vert n&apos;est visible que de vous.</p>
        </div>
        <QuestionPreview type={form.type} stem={form.stem} options={form.options} points={form.default_points || 0} correctTrue={form.settings.correct} showKey />
      </aside>
    </div>
  );
}
