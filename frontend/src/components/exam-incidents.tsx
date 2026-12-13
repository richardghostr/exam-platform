"use client";

import clsx from "clsx";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import {
  INCIDENT_STATUS_LABEL,
  SEVERITY_LABEL,
  useDecideIncident,
  useExamIncidents,
  useIncident,
  type ExamDetail,
  type Incident,
  type IncidentStatus,
} from "@/lib/exams";
import { formatDateTime } from "@/lib/org";
import { Badge, Button, EmptyState, Loading, Notice, Select, Textarea } from "./ui";

const DECISIONS: { id: Exclude<IncidentStatus, "open">; label: string; hint: string }[] = [
  { id: "under_review", label: "Je m'en occupe", hint: "Indique aux autres correcteurs que l'incident est en cours d'examen." },
  { id: "dismissed", label: "Écarter", hint: "Le signal ne correspond à aucune irrégularité." },
  { id: "confirmed_minor", label: "Confirmer (mineur)", hint: "Irrégularité avérée sans incidence sur la note. Motivation obligatoire." },
  { id: "confirmed_major", label: "Confirmer (grave)", hint: "Irrégularité avérée à traiter selon le règlement. Motivation obligatoire." },
];

const ACTIVE: IncidentStatus[] = ["open", "under_review"];

function duration(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  const m = Math.floor(seconds / 60);
  return `${m} min ${String(seconds % 60).padStart(2, "0")} s`;
}

function statusTone(s: IncidentStatus) {
  if (s === "open") return "attention" as const;
  if (s === "under_review") return "ink" as const;
  return s === "dismissed" ? ("neutral" as const) : ("done" as const);
}

/** Incidents de surveillance d'un examen : chaque signal automatique attend une décision humaine motivée. */
export function ExamIncidents({ exam }: { exam: ExamDetail }) {
  const [filter, setFilter] = useState<"active" | "all">("active");
  const [selected, setSelected] = useState<string | null>(null);
  const incidents = useExamIncidents(exam.id, exam.status !== "draft");

  if (!exam.proctoring_policy.enabled) {
    return (
      <EmptyState title="Cet examen n'est pas surveillé.">
        Activez la surveillance dans l&apos;onglet Paramètres avant que les étudiants ne commencent : ils devront l&apos;accepter au démarrage.
      </EmptyState>
    );
  }
  if (exam.status === "draft") return <EmptyState title="Pas encore d'incident.">Les signaux apparaîtront ici pendant l&apos;épreuve.</EmptyState>;
  if (incidents.isPending) return <Loading />;
  if (incidents.isError) return <Notice tone="error">{incidents.error.message}</Notice>;

  const rows = incidents.data.filter((i) => filter === "all" || ACTIVE.includes(i.status));
  const waiting = incidents.data.filter((i) => ACTIVE.includes(i.status)).length;

  return (
    <div className="flex flex-col gap-5">
      <Notice>
        Signal automatique, à vérifier. Un incident regroupe des signaux détectés par le navigateur de l&apos;étudiant (onglet quitté, visage
        absent…) ; il n&apos;établit pas une fraude. Seule votre décision, motivée, a une valeur.
      </Notice>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="text-graphite">
          {waiting ? `${waiting} incident${waiting > 1 ? "s" : ""} en attente de décision` : "Aucun incident en attente de décision."}
        </p>
        <Select label="Afficher" value={filter} onChange={(e) => setFilter(e.target.value as "active" | "all")} className="w-56">
          <option value="active">En attente de décision</option>
          <option value="all">Tous les incidents</option>
        </Select>
      </div>
      {rows.length === 0 ? (
        <EmptyState title={filter === "active" ? "Rien à examiner." : "Aucun signal pour cet examen."} />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] border-collapse text-left">
            <thead>
              <tr className="border-b border-seyes text-sm text-graphite">
                <th scope="col" className="py-2 pr-4 font-semibold">Étudiant</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Signal</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Gravité indicative</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Durée</th>
                <th scope="col" className="py-2 font-semibold">Décision</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => (
                <IncidentRow key={i.id} incident={i} open={selected === i.id} onToggle={() => setSelected(selected === i.id ? null : i.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IncidentRow({ incident: i, open, onToggle }: { incident: Incident; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className={clsx("border-b border-seyes-soft", open && "bg-paper")}>
        <td className="py-3 pr-4">
          <button type="button" onClick={onToggle} aria-expanded={open} className="text-left font-semibold text-ink hover:underline">
            {i.student_name}
          </button>
          <span className="block text-sm text-graphite">{formatDateTime(i.first_at)}</span>
        </td>
        <td className="py-3 pr-4">
          {i.type_label}
          {i.event_count > 1 && <span className="text-sm text-graphite"> ({i.event_count} fois)</span>}
        </td>
        <td className="py-3 pr-4 text-sm">{SEVERITY_LABEL[i.severity]}</td>
        <td className="figure py-3 pr-4 text-sm">{i.total_seconds ? duration(i.total_seconds) : "—"}</td>
        <td className="py-3"><Badge tone={statusTone(i.status)}>{INCIDENT_STATUS_LABEL[i.status]}</Badge></td>
      </tr>
      {open && (
        <tr className="border-b border-seyes bg-paper">
          <td colSpan={5} className="px-2 pb-5">
            <IncidentPanel id={i.id} />
          </td>
        </tr>
      )}
    </>
  );
}

function IncidentPanel({ id }: { id: string }) {
  const detail = useIncident(id);
  const decide = useDecideIncident(id);
  const [decision, setDecision] = useState<(typeof DECISIONS)[number]["id"]>("dismissed");
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);

  if (detail.isPending) return <Loading />;
  if (detail.isError) return <Notice tone="error">{detail.error.message}</Notice>;
  const d = detail.data;
  const needsComment = decision.startsWith("confirmed");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await decide.mutateAsync({ decision, comment: comment.trim() || undefined });
      setComment("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Décision non enregistrée.");
    }
  }

  return (
    <div className="grid gap-6 pt-2 lg:grid-cols-2">
      <section aria-label="Signaux reçus">
        {d.summary && <p className="mb-4 rounded-control bg-paper-deep px-3 py-2 text-sm whitespace-pre-wrap">{d.summary}</p>}
        <h3 className="mb-2 text-base">Signaux reçus</h3>
        <ol className="flex flex-col gap-1 text-sm">
          {d.events.map((ev, n) => {
            const secs = Math.round((new Date(ev.ended_at).getTime() - new Date(ev.started_at).getTime()) / 1000);
            return (
              <li key={n} className="flex flex-wrap gap-x-3">
                <span className="figure">{new Date(ev.started_at).toLocaleTimeString("fr-FR")}</span>
                <span>{secs > 0 ? `pendant ${duration(secs)}` : "ponctuel"}</span>
                <span className="text-graphite">confiance {Math.round(ev.confidence * 100)} %</span>
              </li>
            );
          })}
        </ol>
        {d.decisions.length > 0 && (
          <>
            <h3 className="mt-5 mb-2 text-base">Historique des décisions</h3>
            <ol className="flex flex-col gap-2 text-sm">
              {d.decisions.map((x) => (
                <li key={x.created_at}>
                  <span className="font-semibold">{INCIDENT_STATUS_LABEL[x.decision]}</span> par {x.decided_by_name}, {formatDateTime(x.created_at)}
                  {x.comment && <span className="block whitespace-pre-wrap text-graphite">« {x.comment} »</span>}
                </li>
              ))}
            </ol>
          </>
        )}
      </section>
      <form onSubmit={submit} className="flex flex-col gap-3" aria-label="Décision">
        <fieldset>
          <legend className="mb-1 text-sm font-semibold text-ink-deep">Votre décision</legend>
          {DECISIONS.map((o) => (
            <label key={o.id} className="flex cursor-pointer items-start gap-3 py-1">
              <input type="radio" name={`decision-${id}`} value={o.id} checked={decision === o.id} onChange={() => setDecision(o.id)} className="mt-1 size-4 accent-ink" />
              <span>
                <span className="text-ink-deep">{o.label}</span>
                <span className="block text-sm text-graphite">{o.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Textarea
          label={needsComment ? "Motivation (obligatoire)" : "Commentaire (facultatif)"}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          rows={3}
          maxLength={5000}
          required={needsComment}
        />
        {error && <Notice tone="error">{error}</Notice>}
        <div>
          <Button type="submit" pending={decide.isPending}>Enregistrer la décision</Button>
        </div>
      </form>
    </div>
  );
}
