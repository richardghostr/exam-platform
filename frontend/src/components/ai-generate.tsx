"use client";

import { useState } from "react";
import { ApiError } from "@/lib/api";
import { useGenerateQuestions, type GenerateResult } from "@/lib/ai";
import { TYPE_LABELS, useSubjects, type QuestionType } from "@/lib/exams";
import { Button, Checkbox, Field, Notice, Select, Textarea } from "./ui";

/** Génération de questions par l'IA : elles arrivent en brouillon dans la banque, à relire. */
export function AIGenerate({ onClose, onDone }: { onClose: () => void; onDone: (r: GenerateResult) => void }) {
  const subjects = useSubjects();
  const generate = useGenerateQuestions();
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState("");
  const [types, setTypes] = useState<QuestionType[]>(["single_choice"]);
  const [count, setCount] = useState("5");
  const [pts, setPts] = useState("1");
  const [source, setSource] = useState("");
  const [subject, setSubject] = useState("");

  const toggle = (t: QuestionType) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  function submit(e: React.FormEvent) {
    e.preventDefault();
    generate.mutate(
      {
        topic: topic.trim(),
        level: level.trim() || null,
        types,
        count: Number(count),
        points: Number(pts.replace(",", ".")),
        source_text: source.trim() || null,
        subject_id: subject || null,
      },
      { onSuccess: onDone },
    );
  }

  const err = generate.error;
  const message = err instanceof ApiError ? (Object.values(err.fieldErrors())[0] ?? err.message) : err ? "Génération impossible." : null;

  return (
    <section className="max-w-3xl" aria-labelledby="ai-gen">
      <h2 id="ai-gen" className="mb-2">Générer des questions avec l&apos;IA</h2>
      <p className="mb-5 text-graphite">
        Les questions proposées arrivent dans votre banque en brouillon : relisez l&apos;énoncé, les réponses et le barème de
        chacune avant de la marquer prête. Un examen contenant un brouillon ne peut pas être publié.
      </p>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Sujet" hint="Ce que les questions doivent évaluer." value={topic} onChange={(e) => setTopic(e.target.value)} required minLength={3} maxLength={500} />
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Niveau (facultatif)" placeholder="ex. Terminale, L2" value={level} onChange={(e) => setLevel(e.target.value)} maxLength={100} />
          <Field label="Nombre de questions" type="number" min={1} max={10} value={count} onChange={(e) => setCount(e.target.value)} required />
          <Field label="Points par question" inputMode="decimal" pattern="[0-9]+([.,][0-9]{1,2})?" value={pts} onChange={(e) => setPts(e.target.value)} required />
        </div>
        <fieldset>
          <legend className="mb-2 text-sm font-semibold text-ink-deep">Types de questions</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(Object.keys(TYPE_LABELS) as QuestionType[]).map((t) => (
              <Checkbox key={t} label={TYPE_LABELS[t]} checked={types.includes(t)} onChange={() => toggle(t)} />
            ))}
          </div>
        </fieldset>
        {subjects.data && subjects.data.length > 0 && (
          <Select label="Matière (facultatif)" value={subject} onChange={(e) => setSubject(e.target.value)}>
            <option value="">Aucune</option>
            {subjects.data.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        )}
        <Textarea
          label="Texte de référence (facultatif)"
          hint="Extrait de cours ou document : les questions s'appuieront uniquement dessus. Il est envoyé au fournisseur d'IA."
          rows={5}
          maxLength={30000}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
        {message && <Notice tone="error">{message}</Notice>}
        <div className="flex flex-wrap gap-3">
          <Button type="submit" pending={generate.isPending} disabled={types.length === 0}>
            {generate.isPending ? "Génération en cours…" : "Générer les questions"}
          </Button>
          <Button type="button" variant="secondary" onClick={onClose} disabled={generate.isPending}>Annuler</Button>
        </div>
      </form>
    </section>
  );
}
