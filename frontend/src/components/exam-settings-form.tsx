"use client";

import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { fromLocalInput, toLocalInput, useSubjects, type ExamDetail, type ExamSettingsInput } from "@/lib/exams";
import { Button, Checkbox, Field, Notice, Select, Textarea } from "./ui";
import type { ExamPolicy } from "@/lib/exams";

function defaults(): ExamSettingsInput {
  const start = new Date();
  start.setMinutes(0, 0, 0);
  start.setHours(start.getHours() + 24);
  const end = new Date(start.getTime() + 2 * 3600_000);
  return {
    title: "", description: null, instructions: null, subject_id: null,
    opens_at: start.toISOString(), closes_at: end.toISOString(), duration_minutes: 60, max_attempts: 1, passing_score_pct: 50,
    shuffle_questions: false, shuffle_options: false,
    results_policy: { show_score: true, show_answers: true, show_correct_answers: true, show_feedback: true },
    proctoring_policy: {},
  };
}

function fromExam(e: ExamDetail): ExamSettingsInput {
  return {
    title: e.title, description: e.description, instructions: e.instructions, subject_id: e.subject_id, opens_at: e.opens_at,
    closes_at: e.closes_at, duration_minutes: e.duration_minutes, max_attempts: e.max_attempts, passing_score_pct: e.passing_score_pct,
    shuffle_questions: e.shuffle_questions, shuffle_options: e.shuffle_options, results_policy: e.results_policy,
    proctoring_policy: e.proctoring_policy,
  };
}

export function ExamSettingsForm({ exam, onSaved }: { exam?: ExamDetail; onSaved: (e: ExamDetail) => void }) {
  const [form, setForm] = useState<ExamSettingsInput>(() => (exam ? fromExam(exam) : defaults()));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);
  const subjects = useSubjects();
  const set = <K extends keyof ExamSettingsInput>(k: K, v: ExamSettingsInput[K]) => {
    setSaved(false);
    setForm((f) => ({ ...f, [k]: v }));
  };
  const setPolicy = (k: keyof ExamSettingsInput["results_policy"], v: boolean) => set("results_policy", { ...form.results_policy, [k]: v });
  const setWatch = <K extends keyof ExamPolicy>(k: K, v: ExamPolicy[K]) => set("proctoring_policy", { ...form.proctoring_policy, [k]: v });
  const watch = form.proctoring_policy;
  const published = exam?.status === "published";
  // Les étudiants ont accepté une surveillance précise : elle ne change plus une fois la composition commencée.
  const watchLocked = published && (exam?.submitted ?? 0) + (exam?.in_progress ?? 0) > 0;
  const locked = exam?.status === "closed" || exam?.status === "archived";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const body = { ...form, description: form.description?.trim() || null, instructions: form.instructions?.trim() || null };
      const out = await api<ExamDetail>(exam ? `/exams/${exam.id}` : "/exams", { method: exam ? "PUT" : "POST", body });
      setSaved(true);
      onSaved(out);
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
    <form onSubmit={submit} className="flex max-w-3xl flex-col gap-5">
      {published && (
        <Notice>
          L&apos;examen est publié. Dès qu&apos;un étudiant a commencé, la durée, l&apos;ouverture et le nombre de tentatives ne peuvent plus
          être réduits ; vous pouvez toujours prolonger la fermeture.
        </Notice>
      )}
      {locked && <Notice>Cet examen est fermé : ses paramètres ne sont plus modifiables.</Notice>}
      <fieldset disabled={locked} className="flex flex-col gap-5">
      <Field label="Titre" value={form.title} onChange={(e) => set("title", e.target.value)} required maxLength={200} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Matière" value={form.subject_id ?? ""} onChange={(e) => set("subject_id", e.target.value || null)}>
          <option value="">Aucune</option>
          {subjects.data?.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </Select>
        <Field label="Durée (minutes)" type="number" min={1} max={1440} value={form.duration_minutes} onChange={(e) => set("duration_minutes", Number(e.target.value))} required />
        <Field label="Ouverture" type="datetime-local" value={toLocalInput(form.opens_at)} onChange={(e) => e.target.value && set("opens_at", fromLocalInput(e.target.value))} required />
        <Field label="Fermeture" type="datetime-local" value={toLocalInput(form.closes_at)} onChange={(e) => e.target.value && set("closes_at", fromLocalInput(e.target.value))} required hint="Une copie commencée tard s'arrête à la fermeture." />
        <Field label="Tentatives autorisées" type="number" min={1} max={10} value={form.max_attempts} onChange={(e) => set("max_attempts", Number(e.target.value))} />
        <Field label="Seuil de réussite (%)" type="number" min={0} max={100} value={form.passing_score_pct} onChange={(e) => set("passing_score_pct", Number(e.target.value))} />
      </div>
      <Textarea label="Consignes données aux étudiants" value={form.instructions ?? ""} onChange={(e) => set("instructions", e.target.value)} rows={3} />
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-ink-deep">Ordre</legend>
        <Checkbox label="Mélanger les questions dans chaque partie" checked={form.shuffle_questions} onChange={(e) => set("shuffle_questions", e.target.checked)} />
        <Checkbox label="Mélanger les propositions des QCM" checked={form.shuffle_options} onChange={(e) => set("shuffle_options", e.target.checked)} />
      </fieldset>
      <fieldset>
        <legend className="mb-1 text-sm font-semibold text-ink-deep">Une fois les résultats publiés, l&apos;étudiant voit</legend>
        <Checkbox label="sa note" checked={form.results_policy.show_score} onChange={(e) => setPolicy("show_score", e.target.checked)} />
        <Checkbox label="ses réponses, question par question" checked={form.results_policy.show_answers} onChange={(e) => setPolicy("show_answers", e.target.checked)} />
        <Checkbox label="les bonnes réponses et les explications" checked={form.results_policy.show_correct_answers} onChange={(e) => setPolicy("show_correct_answers", e.target.checked)} />
        <Checkbox label="vos commentaires" checked={form.results_policy.show_feedback} onChange={(e) => setPolicy("show_feedback", e.target.checked)} />
      </fieldset>
      <fieldset disabled={watchLocked}>
        <legend className="mb-1 text-sm font-semibold text-ink-deep">Mode examen sécurisé</legend>
        <p className="mb-2 max-w-prose text-sm text-graphite">
          Restrictions de la page d&apos;examen, sans collecte de données. Un navigateur ne permet pas de verrouiller l&apos;ordinateur :
          Alt+Tab, la touche Windows ou un second appareil restent possibles. Pour un verrouillage complet, il faut un navigateur
          sécurisé (voir la documentation).
          {watchLocked && " Des étudiants ont commencé : ces règles ne peuvent plus être modifiées."}
        </p>
        <Checkbox label="Plein écran obligatoire" hint="L'étudiant doit passer en plein écran pour commencer ; hors plein écran, les questions sont masquées." checked={Boolean(watch.fullscreen_required)} onChange={(e) => setWatch("fullscreen_required", e.target.checked)} />
        <Checkbox label="Interdire le copier-coller" hint="Copier, couper, coller, tout sélectionner, imprimer, enregistrer, glisser-déposer. À laisser décoché si l'épreuve demande de copier du code ou une formule." checked={Boolean(watch.block_clipboard)} onChange={(e) => setWatch("block_clipboard", e.target.checked)} />
        <Checkbox label="Interdire le clic droit" checked={Boolean(watch.block_context_menu)} onChange={(e) => setWatch("block_context_menu", e.target.checked)} />
        <Checkbox label="Sortie par code uniquement" hint="« Quitter l'examen » exige un code que vous générez depuis l'onglet Copies et communiquez de vive voix. La copie est alors remise définitivement." checked={Boolean(watch.exit_code_required)} onChange={(e) => setWatch("exit_code_required", e.target.checked)} />
      </fieldset>
      <fieldset disabled={watchLocked}>
        <legend className="mb-1 text-sm font-semibold text-ink-deep">Surveillance</legend>
        <p className="mb-2 max-w-prose text-sm text-graphite">
          L&apos;étudiant voit la liste de ce qui est observé et doit l&apos;accepter avant de commencer. L&apos;analyse se fait dans son
          navigateur : aucune image ni aucun son n&apos;est transmis, seulement des signaux que vous examinez ensuite.
        </p>
        <Checkbox
          label="Surveiller cet examen"
          checked={Boolean(watch.enabled)}
          onChange={(e) =>
            set("proctoring_policy", e.target.checked
              ? { ...watch, enabled: true, browser: true }
              : { ...watch, enabled: false, browser: false, camera: false, microphone: false, max_exits: null, exits_action: "warn" })
          }
        />
        {watch.enabled && (
          <div className="ml-7 flex flex-col">
            <Checkbox label="Navigateur" hint="Onglet ou fenêtre quittés, sorties du plein écran, copier-coller." checked={Boolean(watch.browser)} onChange={(e) => setWatch("browser", e.target.checked)} />
            <Checkbox label="Caméra" hint="Visage absent, plusieurs visages, tête détournée." checked={Boolean(watch.camera)} onChange={(e) => setWatch("camera", e.target.checked)} />
            <Checkbox label="Micro" hint="Parole prolongée dans la pièce." checked={Boolean(watch.microphone)} onChange={(e) => setWatch("microphone", e.target.checked)} />
            {(watch.browser || watch.fullscreen_required) && (
              <div className="mt-3 flex flex-wrap items-end gap-4">
                <Field
                  label="Sorties tolérées"
                  hint="Onglet masqué ou plein écran quitté. Vide : pas de limite."
                  type="number"
                  min={0}
                  max={50}
                  value={watch.max_exits ?? ""}
                  onChange={(e) => {
                    const v = e.target.value === "" ? null : Number(e.target.value);
                    set("proctoring_policy", { ...watch, max_exits: v, exits_action: v === null ? "warn" : watch.exits_action ?? "warn" });
                  }}
                  className="w-40"
                />
                {watch.max_exits !== null && watch.max_exits !== undefined && (
                  <Select label="Au-delà" value={watch.exits_action ?? "warn"} onChange={(e) => setWatch("exits_action", e.target.value as "warn" | "submit")}>
                    <option value="warn">Avertir l&apos;étudiant et vous signaler</option>
                    <option value="submit">Remettre la copie d&apos;office</option>
                  </Select>
                )}
              </div>
            )}
          </div>
        )}
        <p className="mt-2 max-w-prose text-sm text-graphite">
          Coupure de connexion ou fermeture accidentelle : l&apos;étudiant reprend sa copie en revenant sur la page, tant que le temps
          n&apos;est pas écoulé. Le chronomètre est tenu par le serveur et ne s&apos;arrête pas.
        </p>
      </fieldset>
      </fieldset>
      {error && <Notice tone="error">{error}</Notice>}
      {saved && exam && <Notice tone="success">Paramètres enregistrés.</Notice>}
      <div hidden={locked}>
        <Button type="submit" pending={pending}>{exam ? "Enregistrer les paramètres" : "Créer l'examen"}</Button>
      </div>
    </form>
  );
}
