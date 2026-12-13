"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ApiError } from "@/lib/api";
import {
  ATTEMPT_STATUS_LABEL,
  SUBMIT_REASON_LABEL,
  points,
  useClasses,
  useExam,
  useExamAction,
  useExamAttempts,
  type ExamDetail,
} from "@/lib/exams";
import { formatDateTime } from "@/lib/org";
import { ExamContentEditor } from "./exam-content-editor";
import { ExamIncidents } from "./exam-incidents";
import { ExamSettingsForm } from "./exam-settings-form";
import { ExamAnalyticsPanel } from "./exam-analytics";
import { PhaseBadge } from "./exam-table";
import { Badge, Button, Checkbox, EmptyState, FigureRow, Loading, Notice, PageHeader, Tabs } from "./ui";

type Tab = "settings" | "content" | "assignments" | "attempts" | "stats" | "incidents";

/** Gestion complète d'un examen. `base` : /teacher ou /admin (l'administrateur voit tous les examens de l'établissement). */
export function ExamManager({ id, base }: { id: string; base: string }) {
  const exam = useExam(id);
  const params = useSearchParams();
  const router = useRouter();
  const tab = (params.get("tab") as Tab | null) ?? (exam.data?.status === "draft" ? "content" : "attempts");
  const setTab = (t: Tab) => router.replace(`?tab=${t}`, { scroll: false });

  if (exam.isPending) return <Loading />;
  if (exam.isError) return <Notice tone="error">{exam.error.message}</Notice>;
  const e = exam.data;

  return (
    <>
      <PageHeader title={e.title} description={`${e.question_count} question${e.question_count > 1 ? "s" : ""} · ${points(e.max_points)} point${e.max_points >= 2 ? "s" : ""} · ${e.duration_minutes} minutes`} actions={<PhaseBadge phase={e.phase} />} />
      <Lifecycle exam={e} base={base} />
      <Tabs<Tab>
        label="Sections de l'examen"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "content", label: "Questions" },
          { id: "settings", label: "Paramètres" },
          { id: "assignments", label: "Attribution" },
          { id: "attempts", label: `Copies (${e.submitted})` },
          ...(e.status !== "draft" ? [{ id: "stats" as const, label: "Statistiques" }] : []),
          ...(e.proctoring_policy.enabled ? [{ id: "incidents" as const, label: "Surveillance" }] : []),
        ]}
      />
      <div role="tabpanel">
        {tab === "settings" && <ExamSettingsForm key={e.status} exam={e} onSaved={() => exam.refetch()} />}
        {tab === "content" && <ExamContentEditor key={`${e.status}-${e.question_count}`} exam={e} onSaved={() => exam.refetch()} />}
        {tab === "assignments" && <Assignments exam={e} />}
        {tab === "attempts" && <Attempts exam={e} base={base} />}
        {tab === "stats" && <ExamAnalyticsPanel exam={e} />}
        {tab === "incidents" && <ExamIncidents exam={e} />}
      </div>
    </>
  );
}

function Lifecycle({ exam, base }: { exam: ExamDetail; base: string }) {
  const action = useExamAction(exam.id);
  const router = useRouter();
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string; list?: string[] } | null>(null);

  async function run(path: string, success: string, opts: { method?: "POST" | "DELETE"; confirm?: string } = {}) {
    if (opts.confirm && !window.confirm(opts.confirm)) return;
    setMessage(null);
    try {
      const out = await action.mutateAsync({ path, method: opts.method });
      if (path === "/duplicate" && out?.id) return router.push(`${base}/exams/${out.id}`);
      if (opts.method === "DELETE") return router.push(base);
      setMessage({ tone: "success", text: success });
    } catch (e) {
      if (e instanceof ApiError) setMessage({ tone: "error", text: e.message, list: e.problem.problems });
      else setMessage({ tone: "error", text: "Action impossible." });
    }
  }

  const s = exam.status;
  return (
    <div className="mb-8 flex flex-col gap-4">
      {s === "draft" && exam.problems.length > 0 && (
        <Notice>
          Avant de publier :
          <ul className="mt-1 list-disc pl-5">{exam.problems.map((p) => <li key={p}>{p}</li>)}</ul>
        </Notice>
      )}
      {s !== "draft" && (
        <div className="grid max-w-3xl gap-x-8 sm:grid-cols-2">
          <FigureRow value={`${exam.submitted}/${exam.assigned_students}`} label="copies remises" />
          <FigureRow value={exam.in_progress} label="en cours de composition" />
          <FigureRow value={exam.pending_reviews} label="réponses à corriger" tone={exam.pending_reviews ? "attention" : undefined} />
        </div>
      )}
      {s !== "draft" && (
        <p className="text-sm text-graphite">
          Ouvert du {formatDateTime(exam.opens_at)} au {formatDateTime(exam.closes_at)}
          {exam.results_published && " · résultats publiés"}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {s === "draft" && <Button onClick={() => run("/publish", "Examen publié : les étudiants attribués ont été prévenus.")} disabled={exam.problems.length > 0} pending={action.isPending}>Publier</Button>}
        {s === "published" && exam.in_progress + exam.submitted === 0 && <Button variant="secondary" onClick={() => run("/unpublish", "L'examen est redevenu un brouillon.")}>Repasser en brouillon</Button>}
        {s === "published" && (
          <Button variant="secondary" onClick={() => run("/close", "Examen fermé : les copies en cours ont été remises.", { confirm: exam.in_progress ? `${exam.in_progress} étudiant(s) composent encore. Leurs copies seront remises en l'état. Fermer l'examen ?` : "Fermer l'examen maintenant ?" })}>
            Fermer l&apos;examen
          </Button>
        )}
        {exam.phase === "closed" && !exam.results_published && (
          <Button onClick={() => run("/publish-results", "Résultats publiés : chaque étudiant a été notifié.")} disabled={exam.pending_reviews > 0} title={exam.pending_reviews ? "Corrigez d'abord toutes les réponses en attente" : undefined}>
            Publier les résultats
          </Button>
        )}
        {exam.phase === "closed" && exam.results_published && exam.submitted > 0 && (
          <Button variant="secondary" onClick={() => run("/publish-results", "Résultats mis à jour : les copies corrigées depuis la publication sont visibles.")}>Republier les résultats</Button>
        )}
        <Button variant="secondary" onClick={() => run("/duplicate", "")}>Dupliquer</Button>
        {s !== "archived" && (s === "draft" || exam.phase === "closed") && (
          <Button variant="danger" onClick={() => run("", "", { method: "DELETE", confirm: s === "draft" ? "Supprimer ce brouillon ? (Il sera archivé s'il a déjà été publié.)" : "Archiver cet examen ? Les copies et les notes sont conservées." })}>
            {s === "draft" ? "Supprimer" : "Archiver"}
          </Button>
        )}
      </div>
      {message && (
        <Notice tone={message.tone}>
          {message.text}
          {message.list && <ul className="mt-1 list-disc pl-5">{message.list.map((p) => <li key={p}>{p}</li>)}</ul>}
        </Notice>
      )}
    </div>
  );
}

function Assignments({ exam }: { exam: ExamDetail }) {
  const classes = useClasses();
  const action = useExamAction(exam.id);
  const [selected, setSelected] = useState(() => new Set(exam.class_ids));
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const closed = exam.status === "closed" || exam.status === "archived";

  async function save() {
    setMessage(null);
    try {
      const out = await action.mutateAsync({ path: "/assignments", method: "PUT", body: { class_ids: [...selected], user_ids: exam.user_ids } });
      setMessage({ tone: "success", text: `Attribution enregistrée : ${out.assigned_students} étudiant(s) concerné(s).` });
    } catch (e) {
      setMessage({ tone: "error", text: e instanceof ApiError ? e.message : "Enregistrement impossible." });
    }
  }

  if (classes.isPending) return <Loading />;
  if (classes.isError) return <Notice tone="error">{classes.error.message}</Notice>;
  const active = classes.data.filter((c) => !c.archived);
  if (active.length === 0) {
    return <EmptyState title="Vous n'êtes rattaché à aucune classe.">L&apos;administration de l&apos;établissement vous ajoute aux classes dans lesquelles vous enseignez.</EmptyState>;
  }
  return (
    <div className="flex max-w-2xl flex-col gap-4">
      <p className="text-graphite">Tous les étudiants actifs des classes cochées pourront composer, y compris ceux ajoutés plus tard.</p>
      <fieldset disabled={closed}>
        <legend className="sr-only">Classes</legend>
        {active.map((c) => (
          <Checkbox
            key={c.id}
            label={`${c.name} (${c.academic_year})`}
            hint={`${c.student_count} étudiant${c.student_count > 1 ? "s" : ""}`}
            checked={selected.has(c.id)}
            onChange={(e) => {
              const next = new Set(selected);
              if (e.target.checked) next.add(c.id);
              else next.delete(c.id);
              setSelected(next);
            }}
          />
        ))}
      </fieldset>
      {exam.user_ids.length > 0 && <p className="text-sm text-graphite">Plus {exam.user_ids.length} étudiant(s) attribué(s) individuellement par l&apos;administration.</p>}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      {!closed && <div><Button onClick={save} pending={action.isPending}>Enregistrer l&apos;attribution</Button></div>}
    </div>
  );
}

function Attempts({ exam, base }: { exam: ExamDetail; base: string }) {
  const rows = useExamAttempts(exam.id, exam.status !== "draft");
  if (exam.status === "draft") return <EmptyState title="Pas encore de copie.">Les copies apparaîtront ici une fois l&apos;examen publié.</EmptyState>;
  if (rows.isPending) return <Loading />;
  if (rows.isError) return <Notice tone="error">{rows.error.message}</Notice>;
  if (rows.data.length === 0) return <EmptyState title="Aucun étudiant n'a encore commencé." />;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] border-collapse text-left">
        <thead>
          <tr className="border-b border-seyes text-sm text-graphite">
            <th scope="col" className="py-2 pr-4 font-semibold">Étudiant</th>
            <th scope="col" className="py-2 pr-4 font-semibold">État</th>
            <th scope="col" className="py-2 pr-4 font-semibold">Remise</th>
            <th scope="col" className="py-2 text-right font-semibold">Note</th>
          </tr>
        </thead>
        <tbody>
          {rows.data.map((a) => (
            <tr key={a.id} className="border-b border-seyes-soft">
              <td className="py-3 pr-4">
                {a.status === "in_progress" ? a.student_name : (
                  <Link href={`${base}/attempts/${a.id}`} className="font-semibold text-ink hover:underline">{a.student_name}</Link>
                )}
                {a.number > 1 && <span className="text-sm text-graphite"> — tentative {a.number}</span>}
              </td>
              <td className="py-3 pr-4">
                <Badge tone={a.status === "submitted" ? "attention" : a.status === "in_progress" ? "ink" : "done"}>{ATTEMPT_STATUS_LABEL[a.status]}</Badge>
                {a.pending_reviews > 0 && <span className="ml-2 text-sm text-margin">{a.pending_reviews} à corriger</span>}
                {a.open_incidents > 0 && (
                  <Link href="?tab=incidents" className="ml-2 text-sm text-margin hover:underline">
                    {a.open_incidents} signal{a.open_incidents > 1 ? "s" : ""} à vérifier
                  </Link>
                )}
              </td>
              <td className="py-3 pr-4 text-sm text-graphite">
                {a.submitted_at ? `${formatDateTime(a.submitted_at)} (${SUBMIT_REASON_LABEL[a.submit_reason ?? "user"]})` : "—"}
              </td>
              <td className="figure py-3 text-right">{a.score_points === null ? "—" : `${points(a.score_points)} / ${points(a.max_points)}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
