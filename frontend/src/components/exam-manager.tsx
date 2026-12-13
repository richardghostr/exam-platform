"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import {
  ATTEMPT_STATUS_LABEL,
  SUBMIT_REASON_LABEL,
  points,
  useClasses,
  useExam,
  useExamAction,
  useExamAttempts,
  type AttemptRow,
  type ExamDetail,
} from "@/lib/exams";
import { formatDateTime } from "@/lib/org";
import { ExamContentEditor } from "./exam-content-editor";
import { ExamIncidents } from "./exam-incidents";
import { ExamSettingsForm } from "./exam-settings-form";
import { ExamAnalyticsPanel } from "./exam-analytics";
import { PhaseBadge } from "./exam-table";
import { Badge, Button, Checkbox, EmptyState, Loading, Menu, Meter, Notice, PageHeader, Stepper, Tabs, useConfirm, type MenuItem, type Step } from "./ui";
import { formatDuration, formatWindow, plural } from "@/lib/format";
import { useNow } from "@/lib/use-now";
import { Archive, Copy, Undo2 } from "lucide-react";
import clsx from "clsx";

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

  const crumbs = base === "/admin" ? [{ label: "Examens", href: "/admin/exams" }, { label: e.title }] : [{ label: "Mes examens", href: "/teacher/exams" }, { label: e.title }];
  return (
    <>
      <PageHeader
        crumbs={crumbs}
        title={e.title}
        meta={<PhaseBadge phase={e.phase} />}
        description={
          <>
            {plural(e.question_count, "question")} · {points(e.max_points)} point{e.max_points >= 2 ? "s" : ""} · {formatDuration(e.duration_minutes)} · {formatWindow(e.opens_at, e.closes_at)}
            {base === "/admin" && ` · ${e.owner_name}`}
          </>
        }
      />
      <Lifecycle exam={e} base={base} onStep={setTab} tab={tab} />
      <Tabs<Tab>
        label="Sections de l'examen"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "content", label: "Questions", count: e.question_count },
          { id: "settings", label: "Paramètres" },
          { id: "assignments", label: "Attribution", count: e.assigned_students },
          { id: "attempts", label: "Copies", count: e.submitted, attention: e.pending_reviews > 0 },
          ...(e.status !== "draft" ? [{ id: "stats" as const, label: "Statistiques" }] : []),
          ...(e.proctoring_policy.enabled ? [{ id: "incidents" as const, label: "Surveillance", ...(e.open_incidents ? { count: e.open_incidents, attention: true } : {}) }] : []),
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

/** Feuille de route d'un brouillon : ce qui est fait, ce qui reste, et ce qui bloque la publication. */
function Roadmap({ exam, tab, onStep }: { exam: ExamDetail; tab: Tab; onStep: (t: Tab) => void }) {
  const p = exam.proctoring_policy;
  const secure = p.fullscreen_required || p.block_clipboard || p.block_context_menu || p.exit_code_required;
  const now = useNow();
  const expired = exam.closes_at !== null && new Date(exam.closes_at).getTime() <= now;
  const steps: (Step & { tab: Tab })[] = [
    { id: "info", tab: "settings", label: "Informations", done: !expired, hint: expired ? "Fermeture déjà passée" : formatDuration(exam.duration_minutes) },
    { id: "questions", tab: "content", label: "Questions", done: exam.question_count > 0, hint: exam.question_count ? plural(exam.question_count, "question") : undefined },
    { id: "students", tab: "assignments", label: "Étudiants", done: exam.assigned_students > 0, hint: exam.assigned_students ? plural(exam.assigned_students, "étudiant") : undefined },
    { id: "run", tab: "settings", label: "Déroulement", done: false, optional: true, hint: exam.max_attempts > 1 ? `${exam.max_attempts} tentatives` : "Réglages par défaut" },
    { id: "watch", tab: "settings", label: "Surveillance", done: false, optional: true, hint: p.enabled ? "Activée" : secure ? "Mode sécurisé" : "Facultatif" },
  ];
  const current = steps.find((s) => !s.done && !s.optional && s.tab === tab)?.id ?? steps.find((s) => s.tab === tab)?.id;
  return (
    <Stepper
      label="Feuille de route de l'examen"
      steps={steps}
      current={current}
      onSelect={(id) => onStep(steps.find((s) => s.id === id)!.tab)}
    />
  );
}

function Lifecycle({ exam, base, tab, onStep }: { exam: ExamDetail; base: string; tab: Tab; onStep: (t: Tab) => void }) {
  const action = useExamAction(exam.id);
  const router = useRouter();
  const [ask, confirmation] = useConfirm();
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string; list?: string[] } | null>(null);

  async function run(path: string, success: string, opts: { method?: "POST" | "DELETE" } = {}) {
    setMessage(null);
    try {
      const out = await action.mutateAsync({ path, method: opts.method });
      if (path === "/duplicate" && out?.id) return router.push(`${base}/exams/${out.id}`);
      if (opts.method === "DELETE") return router.push(base === "/admin" ? "/admin/exams" : "/teacher/exams");
      setMessage({ tone: "success", text: success });
    } catch (e) {
      if (e instanceof ApiError) setMessage({ tone: "error", text: e.message, list: e.problem.problems });
      else setMessage({ tone: "error", text: "Action impossible. Vérifiez votre connexion et réessayez." });
    }
  }

  const s = exam.status;
  const close = async () => {
    const ok = await ask({
      title: "Fermer l'examen maintenant ?",
      body: exam.in_progress
        ? `${plural(exam.in_progress, "étudiant compose", "étudiants composent")} encore : leurs copies seront remises en l'état, avec les réponses enregistrées.`
        : "Plus aucun étudiant ne pourra commencer ni reprendre une copie.",
      confirm: "Fermer l'examen",
    });
    if (ok) await run("/close", "Examen fermé : les copies en cours ont été remises.");
  };
  const remove = async () => {
    const draft = s === "draft";
    const ok = await ask({
      title: draft ? "Supprimer ce brouillon ?" : "Archiver cet examen ?",
      body: draft ? "Le brouillon disparaît de vos listes (il est archivé s'il a déjà été publié)." : "L'examen quitte vos listes ; les copies et les notes sont conservées.",
      confirm: draft ? "Supprimer" : "Archiver",
      tone: "danger",
    });
    if (ok) await run("", "", { method: "DELETE" });
  };

  const more: MenuItem[] = [{ label: "Dupliquer", icon: Copy, onSelect: () => void run("/duplicate", "") }];
  if (s === "published" && exam.in_progress + exam.submitted === 0) more.push({ label: "Repasser en brouillon", icon: Undo2, onSelect: () => void run("/unpublish", "L'examen est redevenu un brouillon.") });
  if (s !== "archived" && (s === "draft" || exam.phase === "closed")) more.push({ label: s === "draft" ? "Supprimer le brouillon" : "Archiver", icon: Archive, tone: "danger", onSelect: () => void remove() });

  return (
    <div className="mb-8 flex flex-col gap-4">
      {s === "draft" && <Roadmap exam={exam} tab={tab} onStep={onStep} />}

      <div className="flex flex-col gap-4 rounded-sheet border border-seyes bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        {s === "draft" ? (
          exam.problems.length > 0 ? (
            <div className="text-[0.9375rem]">
              <p className="font-semibold text-ink-deep">Avant de publier :</p>
              <ul className="mt-1 list-disc pl-5 text-graphite">{exam.problems.map((p) => <li key={p}>{p}</li>)}</ul>
            </div>
          ) : (
            <p className="text-[0.9375rem] text-ink-deep">
              <span className="highlighter font-semibold">Prêt à publier.</span> Les étudiants attribués seront prévenus et pourront le passer pendant sa fenêtre d&apos;ouverture.
            </p>
          )
        ) : (
          <dl className="grid flex-1 grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-4">
            <div>
              <dt className="text-sm text-graphite">Copies remises</dt>
              <dd className="mt-1"><Meter value={exam.submitted} max={exam.assigned_students} label="Copies remises" /></dd>
            </div>
            <div>
              <dt className="text-sm text-graphite">En cours de composition</dt>
              <dd className="figure text-xl text-ink-deep">{exam.in_progress}</dd>
            </div>
            <div>
              <dt className="text-sm text-graphite">Réponses à corriger</dt>
              <dd className={clsx("figure text-xl", exam.pending_reviews ? "text-margin" : "text-ink-deep")}>{exam.pending_reviews}</dd>
            </div>
            <div>
              <dt className="text-sm text-graphite">Résultats</dt>
              <dd className="text-[0.9375rem] font-semibold text-ink-deep">{exam.results_published ? "Publiés" : "Non publiés"}</dd>
            </div>
          </dl>
        )}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {s === "draft" && <Button onClick={() => run("/publish", "Examen publié : les étudiants attribués ont été prévenus.")} disabled={exam.problems.length > 0} pending={action.isPending}>Publier</Button>}
          {s === "published" && <Button variant="secondary" onClick={() => void close()}>Fermer l&apos;examen</Button>}
          {exam.phase === "closed" && !exam.results_published && (
            <Button onClick={() => run("/publish-results", "Résultats publiés : chaque étudiant a été notifié.")} disabled={exam.pending_reviews > 0} title={exam.pending_reviews ? "Corrigez d'abord toutes les réponses en attente" : undefined}>
              Publier les résultats
            </Button>
          )}
          {exam.phase === "closed" && exam.results_published && exam.submitted > 0 && (
            <Button variant="secondary" onClick={() => run("/publish-results", "Résultats mis à jour : les copies corrigées depuis la publication sont visibles.")}>Republier les résultats</Button>
          )}
          <Menu label="Autres actions sur l'examen" items={more} />
        </div>
      </div>
      {message && (
        <Notice tone={message.tone}>
          {message.text}
          {message.list && <ul className="mt-1 list-disc pl-5">{message.list.map((p) => <li key={p}>{p}</li>)}</ul>}
        </Notice>
      )}
      {confirmation}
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

function AttemptLine({ a, exam, base, latest }: { a: AttemptRow; exam: ExamDetail; base: string; latest: boolean }) {
  const qc = useQueryClient();
  const [code, setCode] = useState<{ code: string; expires_at: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["attempts", "exam", exam.id] });

  async function issueCode() {
    setBusy(true);
    setError(null);
    try {
      // Affiché ici une seule fois, à dicter à l'étudiant ; le serveur n'en garde qu'une empreinte.
      setCode(await api<{ code: string; expires_at: string }>(`/attempts/${a.id}/exit-code`, { method: "POST" }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Génération impossible.");
    } finally {
      setBusy(false);
    }
  }

  async function grant() {
    const reason = window.prompt(`Autoriser ${a.student_name} à composer de nouveau ? Indiquez le motif (il est conservé dans le journal) :`);
    if (!reason || reason.trim().length < 3) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/exams/${exam.id}/students/${a.student_id}/attempt-grants`, { method: "POST", body: { reason } });
      await refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Autorisation impossible.");
    } finally {
      setBusy(false);
    }
  }

  const exitByCode = Boolean(exam.proctoring_policy.exit_code_required);
  return (
    <tr className="border-b border-seyes-soft align-top">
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
        {a.exit_code_failures > 0 && (
          <span className="ml-2 text-sm text-margin">{a.exit_code_failures} code{a.exit_code_failures > 1 ? "s" : ""} de sortie erroné{a.exit_code_failures > 1 ? "s" : ""}</span>
        )}
      </td>
      <td className="py-3 pr-4 text-sm text-graphite">
        {a.submitted_at ? `${formatDateTime(a.submitted_at)} (${SUBMIT_REASON_LABEL[a.submit_reason ?? "user"]})` : "—"}
      </td>
      <td className="figure py-3 pr-4 text-right">{a.score_points === null ? "—" : `${points(a.score_points)} / ${points(a.max_points)}`}</td>
      <td className="py-3 text-sm">
        <div className="flex flex-col items-start gap-1.5">
          {a.status === "in_progress" && exitByCode && (
            <Button variant="secondary" onClick={issueCode} pending={busy}>{code ? "Nouveau code de sortie" : "Code de sortie"}</Button>
          )}
          {code && a.status === "in_progress" && (
            <p role="status" aria-label="Code de sortie">
              <span className="figure text-lg tracking-widest text-ink-deep">{code.code}</span>
              <span className="block text-graphite">À dicter à l&apos;étudiant ; valable jusqu&apos;à {formatDateTime(code.expires_at)}, une seule fois.</span>
            </p>
          )}
          {a.status !== "in_progress" && latest && (
            <Button variant="quiet" onClick={grant} pending={busy}>Autoriser une nouvelle tentative</Button>
          )}
          {a.extra_attempts > 0 && latest && (
            <span className="text-graphite">{a.extra_attempts} tentative{a.extra_attempts > 1 ? "s" : ""} supplémentaire{a.extra_attempts > 1 ? "s" : ""} accordée{a.extra_attempts > 1 ? "s" : ""}</span>
          )}
          {error && <span className="text-margin">{error}</span>}
        </div>
      </td>
    </tr>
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
            <th scope="col" className="py-2 pr-4 text-right font-semibold">Note</th>
            <th scope="col" className="py-2 font-semibold"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.data.map((a) => (
            <AttemptLine
              key={a.id}
              a={a}
              exam={exam}
              base={base}
              latest={!rows.data.some((b) => b.student_id === a.student_id && b.number > a.number)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}
