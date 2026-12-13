"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, ApiError } from "@/lib/api";
import { ATTEMPT_STATUS_LABEL, SUBMIT_REASON_LABEL, TYPE_LABELS, points, useReview, type Review, type ReviewItem } from "@/lib/exams";
import { CONFIDENCE_LABEL, MET_LABEL, useAIReady, type SuggestionDetails } from "@/lib/ai";
import { formatDateTime } from "@/lib/org";
import { AnswerView } from "./answer-view";
import { Badge, Button, Loading, Notice, PageHeader, Textarea } from "./ui";

const SOURCE_LABEL: Record<string, string> = { auto: "automatique", manual: "enseignant", ai_suggestion: "suggestion IA" };

export function AttemptReview({ id, base }: { id: string; base: string }) {
  const review = useReview(id);
  const aiReady = useAIReady();
  const [onlyPending, setOnlyPending] = useState(false);
  if (review.isPending) return <Loading />;
  if (review.isError) return <Notice tone="error">{review.error.message}</Notice>;
  const r = review.data;
  const a = r.attempt;
  // Numérotation continue d'une partie à l'autre.
  const starts = r.sections.map((_, i) => r.sections.slice(0, i).reduce((acc, x) => acc + x.items.length, 0));

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={`${base}/exams/${r.exam_id}?tab=attempts`} className="text-ink hover:underline">← {r.exam_title}</Link>
      </p>
      <PageHeader
        title={a.student_name}
        description={`Tentative ${a.number} · remise le ${formatDateTime(a.submitted_at)}${a.submit_reason ? ` (${SUBMIT_REASON_LABEL[a.submit_reason]})` : ""}`}
        actions={
          <div className="text-right">
            <p className="figure text-3xl text-ink">{points(a.score_points)} <span className="text-lg text-graphite">/ {points(a.max_points)}</span></p>
            <Badge tone={a.pending_reviews ? "attention" : "done"}>
              {a.pending_reviews ? `${a.pending_reviews} réponse${a.pending_reviews > 1 ? "s" : ""} à corriger` : ATTEMPT_STATUS_LABEL[a.status]}
            </Badge>
          </div>
        }
      />
      {r.results_published && a.status === "published" && (
        <div className="mb-6"><Notice>Les résultats sont publiés : toute modification est immédiatement visible par l&apos;étudiant et reste tracée.</Notice></div>
      )}
      <label className="mb-6 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={onlyPending} onChange={(e) => setOnlyPending(e.target.checked)} className="accent-ink" />
        N&apos;afficher que les réponses à corriger
      </label>
      {r.sections.map((s, si) => (
        <section key={si} className="mb-10">
          {s.title && <h2 className="mb-4">{s.title}</h2>}
          <ol className="flex flex-col gap-6">
            {s.items.map((it, ii) => {
              const n = starts[si] + ii + 1;
              if (onlyPending && !it.needs_review) return null;
              return <GradeCard key={it.question_id} item={it} index={n} attemptId={id} aiReady={aiReady} />;
            })}
          </ol>
        </section>
      ))}
      <Comment review={r} />
    </>
  );
}

const AI_TYPES = new Set(["essay", "short_answer"]);

/** Dernière suggestion IA, si aucune note de l'enseignant n'a été posée depuis. */
function pendingSuggestion(item: ReviewItem) {
  const last = item.history.findLastIndex((h) => h.source === "ai_suggestion");
  if (last < 0 || item.history.slice(last + 1).some((h) => h.source === "manual")) return null;
  const h = item.history[last];
  return { ...h, details: h.details as SuggestionDetails };
}

function GradeCard({ item, index, attemptId, aiReady }: { item: ReviewItem; index: number; attemptId: string; aiReady: boolean }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(item.awarded === null ? "" : String(item.awarded).replace(".", ","));
  const [feedback, setFeedback] = useState(item.feedback ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [asking, setAsking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const k = item.key;
  const suggestion = pendingSuggestion(item);
  const answerText = typeof item.response?.text === "string" ? item.response.text.trim() : "";
  const canAsk = aiReady && AI_TYPES.has(item.type) && answerText !== "";

  async function askAI() {
    setAiError(null);
    setAsking(true);
    try {
      const out = await api<Review>(`/attempts/${attemptId}/answers/${item.question_id}/ai-suggestion`, { method: "POST" });
      qc.setQueryData(["attempts", "review", attemptId], out);
    } catch (err) {
      setAiError(err instanceof ApiError ? err.message : "Suggestion impossible.");
    } finally {
      setAsking(false);
    }
  }

  function adopt() {
    if (!suggestion || suggestion.points === null) return;
    setValue(String(suggestion.points).replace(".", ","));
    setFeedback(suggestion.feedback ?? "");
    setSaved(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const out = await api<Review>(`/attempts/${attemptId}/grades/${item.question_id}`, {
        method: "PUT",
        body: { points: Number(value.replace(",", ".")), feedback: feedback.trim() || null },
      });
      qc.setQueryData(["attempts", "review", attemptId], out);
      qc.invalidateQueries({ queryKey: ["attempts", "exam"] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fieldErrors())[0] ?? err.message) : "Enregistrement impossible.");
    } finally {
      setPending(false);
    }
  }

  return (
    <li className={`rounded-sheet border bg-white p-5 ${item.needs_review ? "border-margin" : "border-seyes"}`} aria-label={`Question ${index}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-graphite">Question {index} · {TYPE_LABELS[item.type]} · {points(item.points)} pt</p>
          <p className="mt-1 whitespace-pre-wrap text-ink-deep">{item.stem}</p>
        </div>
        {item.needs_review ? <Badge tone="attention">À corriger</Badge> : item.grade_source && <Badge tone="done">Note {SOURCE_LABEL[item.grade_source]}</Badge>}
      </div>
      <AnswerView type={item.type} options={item.options} response={item.response} correctIds={k.correct_option_ids} />
      <div className="mt-3 text-sm text-graphite">
        {k.type === "numeric" && <p>Attendu : {k.value} {k.tolerance ? `(± ${k.tolerance})` : ""}</p>}
        {k.type === "short_answer" && <p>Réponses acceptées : {k.accepted_answers.join(" ; ")}</p>}
        {k.model_answer && <p className="whitespace-pre-wrap">Éléments de correction : {k.model_answer}</p>}
      </div>
      {suggestion && <SuggestionBox s={suggestion} max={item.points} onAdopt={adopt} />}
      {canAsk && (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={askAI} pending={asking}>
            {suggestion ? "Demander une nouvelle suggestion (IA)" : "Proposer une note (IA)"}
          </Button>
          <span className="text-sm text-graphite">La suggestion ne change pas la note : c&apos;est vous qui validez.</span>
        </div>
      )}
      {aiError && <div className="mt-3"><Notice tone="error">{aiError}</Notice></div>}
      <form onSubmit={save} className="mt-4 grid gap-3 border-t border-seyes-soft pt-4 sm:grid-cols-[9rem_1fr_auto] sm:items-end">
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-deep">
          Note / {points(item.points)}
          <input
            inputMode="decimal"
            value={value}
            onChange={(e) => { setValue(e.target.value); setSaved(false); }}
            required
            pattern="[0-9]+([.,][0-9]{1,2})?"
            className="figure min-h-11 rounded-control border border-seyes bg-white px-3 text-right text-base font-normal"
          />
        </label>
        <Textarea label="Commentaire pour l'étudiant" rows={1} value={feedback} onChange={(e) => { setFeedback(e.target.value); setSaved(false); }} />
        <Button type="submit" variant={item.needs_review ? "primary" : "secondary"} pending={pending}>
          {item.needs_review ? "Valider la note" : "Modifier la note"}
        </Button>
      </form>
      {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      {saved && !error && <p role="status" className="mt-2 text-sm text-valid">Note enregistrée.</p>}
      {item.history.length > 1 && (
        <details className="mt-3 text-sm text-graphite">
          <summary className="cursor-pointer">Historique ({item.history.length})</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {item.history.map((h, i) => (
              <li key={i}>
                {formatDateTime(h.created_at)} — {SOURCE_LABEL[h.source] ?? h.source}
                {h.grader_name && ` (${h.grader_name})`} : {h.points === null ? "à corriger" : `${points(h.points)} pt`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function SuggestionBox({ s, max, onAdopt }: { s: ReviewItem["history"][number] & { details: SuggestionDetails }; max: number; onAdopt: () => void }) {
  const d = s.details;
  return (
    <aside aria-label="Suggestion IA" className="mt-4 rounded-control border border-dashed border-ink/40 bg-seyes-soft/40 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-semibold text-ink-deep">
          Suggestion IA, à vérifier : <span className="figure">{points(s.points ?? 0)} / {points(max)}</span>
        </p>
        <p className="text-graphite">Confiance {CONFIDENCE_LABEL[d.confidence] ?? d.confidence} · {formatDateTime(s.created_at)}</p>
      </div>
      {d.suspicious_instructions && (
        <div className="mt-3">
          <Notice tone="error">La réponse semble contenir des consignes adressées au correcteur. Relisez-la attentivement : l&apos;IA a reçu l&apos;ordre de les ignorer.</Notice>
        </div>
      )}
      <p className="mt-2 whitespace-pre-wrap text-ink-deep">{d.justification}</p>
      {d.criteria?.length > 0 && (
        <ul className="mt-2 flex flex-col gap-1">
          {d.criteria.map((c, i) => (
            <li key={i}>
              <span className="font-semibold">{c.critere}</span> : {MET_LABEL[c.atteint] ?? c.atteint}
              {c.preuve && <span className="text-graphite"> ({c.preuve})</span>}
            </li>
          ))}
        </ul>
      )}
      {s.feedback && <p className="mt-2"><span className="font-semibold">Commentaire proposé :</span> {s.feedback}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={onAdopt}>Reprendre cette note</Button>
        <span className="text-graphite">Pré-remplit le formulaire ; rien n&apos;est enregistré tant que vous ne validez pas.</span>
      </div>
    </aside>
  );
}

function Comment({ review }: { review: Review }) {
  const qc = useQueryClient();
  const [comment, setComment] = useState(review.teacher_comment ?? "");
  const [state, setState] = useState<"idle" | "pending" | "saved" | "error">("idle");

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setState("pending");
    try {
      const out = await api<Review>(`/attempts/${review.attempt.id}/comment`, { method: "PUT", body: { comment: comment.trim() || null } });
      qc.setQueryData(["attempts", "review", review.attempt.id], out);
      setState("saved");
    } catch {
      setState("error");
    }
  }

  return (
    <form onSubmit={save} className="flex max-w-3xl flex-col gap-3 border-t border-seyes pt-6">
      <Textarea label="Appréciation générale" rows={3} value={comment} onChange={(e) => { setComment(e.target.value); setState("idle"); }} />
      <div className="flex items-center gap-3">
        <Button type="submit" variant="secondary" pending={state === "pending"}>Enregistrer l&apos;appréciation</Button>
        {state === "saved" && <span role="status" className="text-sm text-valid">Appréciation enregistrée.</span>}
        {state === "error" && <span role="alert" className="text-sm text-margin">Enregistrement impossible.</span>}
      </div>
    </form>
  );
}
