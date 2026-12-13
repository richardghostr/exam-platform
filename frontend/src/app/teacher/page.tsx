"use client";

import { ArrowRight, ClipboardList, FilePlus2, Library, PenLine, Plus, Radar } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { PhaseBadge } from "@/components/exam-table";
import { Badge, ButtonLink, EmptyState, Meter, Notice, PageHeader, Panel, Skeleton, Stat } from "@/components/ui";
import { useExams, type ExamSummary } from "@/lib/exams";
import { formatRelative, formatWindow, plural } from "@/lib/format";
import { useMe } from "@/lib/session";
import { useNow } from "@/lib/use-now";

/** Dernière ligne d'une liste bornée : combien il en reste, et où les voir. */
function More({ count, href, noun, nouns }: { count: number; href: string; noun: string; nouns: string }) {
  if (count <= 0) return null;
  return (
    <li>
      <Link href={href} className="flex items-center gap-2 px-5 py-3 text-sm font-semibold text-ink hover:bg-paper hover:underline">
        Voir {count === 1 ? `1 ${noun}` : `les ${count} ${nouns}`} <ArrowRight className="size-4" aria-hidden />
      </Link>
    </li>
  );
}

const toPublish = (e: ExamSummary) => e.phase === "closed" && !e.results_published && e.submitted > 0;

function ExamLine({ e, href, children }: { e: ExamSummary; href: string; children?: React.ReactNode }) {
  return (
    <li>
      <Link href={href} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-5 py-3 hover:bg-paper">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold text-ink-deep">{e.title}</span>
          <span className="text-sm text-graphite">{children}</span>
        </span>
        <PhaseBadge phase={e.phase} />
      </Link>
    </li>
  );
}

function Agenda({ exams }: { exams: ExamSummary[] }) {
  const now = useNow();
  const allLive = exams.filter((e) => e.phase === "open").sort((a, b) => a.closes_at.localeCompare(b.closes_at));
  const live = allLive.slice(0, 5);
  const next = exams.filter((e) => e.phase === "scheduled").sort((a, b) => a.opens_at.localeCompare(b.opens_at)).slice(0, 3);
  return (
    <Panel title="En ce moment et à venir" flush action={<Link href="/teacher/exams" className="text-sm font-semibold text-ink hover:underline">Tous mes examens</Link>}>
      {live.length + next.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-graphite">Aucun examen ouvert ni programmé. Un examen publié apparaît ici jusqu&apos;à sa fermeture.</p>
      ) : (
        <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
          {live.map((e) => (
            <li key={e.id} className="px-5 py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Link href={`/teacher/exams/${e.id}?tab=attempts`} className="min-w-0 flex-1 truncate font-semibold text-ink hover:underline">
                  {e.title}
                </Link>
                <PhaseBadge phase={e.phase} />
              </div>
              <p className="text-sm text-graphite">
                Ferme {formatRelative(e.closes_at, now)} · {plural(e.in_progress, "copie en cours", "copies en cours")}
              </p>
              <div className="mt-2 max-w-sm">
                <Meter value={e.submitted} max={e.assigned_students} label={`Copies remises pour ${e.title}`} />
              </div>
            </li>
          ))}
          {next.map((e) => (
            <ExamLine key={e.id} e={e} href={`/teacher/exams/${e.id}`}>
              Ouvre {formatRelative(e.opens_at, now)} · {formatWindow(e.opens_at, e.closes_at)}
            </ExamLine>
          ))}
          <More count={allLive.length - live.length} href="/teacher/monitoring" noun="examen ouvert" nouns="examens ouverts" />
        </ul>
      )}
    </Panel>
  );
}

function Grading({ exams }: { exams: ExamSummary[] }) {
  const allGrading = exams.filter((e) => e.pending_reviews > 0).sort((a, b) => b.pending_reviews - a.pending_reviews);
  const allPublish = exams.filter(toPublish);
  const grading = allGrading.slice(0, 4);
  const publish = allPublish.slice(0, Math.max(1, 5 - grading.length));
  const rest = allGrading.length + allPublish.length - grading.length - publish.length;
  return (
    <Panel title="Correction" flush>
      {grading.length + publish.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-graphite">Aucune copie n&apos;attend de correction, et tous les résultats prêts sont publiés.</p>
      ) : (
        <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
          {grading.map((e) => (
            <ExamLine key={e.id} e={e} href={`/teacher/exams/${e.id}?tab=attempts`}>
              <span className="text-margin">{plural(e.pending_reviews, "réponse à corriger", "réponses à corriger")}</span> · {plural(e.submitted, "copie remise", "copies remises")}
            </ExamLine>
          ))}
          {publish.map((e) => (
            <ExamLine key={e.id} e={e} href={`/teacher/exams/${e.id}?tab=attempts`}>
              Correction terminée : résultats à publier
            </ExamLine>
          ))}
          <More count={rest} href="/teacher/exams?filtre=todo" noun="autre examen à traiter" nouns="autres examens à traiter" />
        </ul>
      )}
    </Panel>
  );
}

function Drafts({ exams }: { exams: ExamSummary[] }) {
  const drafts = exams.filter((e) => e.phase === "draft").slice(0, 5);
  if (drafts.length === 0) return null;
  return (
    <Panel title="Brouillons à terminer" flush>
      <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
        {drafts.map((e) => (
          <ExamLine key={e.id} e={e} href={`/teacher/exams/${e.id}`}>
            {e.question_count === 0 ? "Aucune question" : plural(e.question_count, "question")}
            {" · "}
            {e.assigned_students === 0 ? "aucun étudiant attribué" : plural(e.assigned_students, "étudiant attribué", "étudiants attribués")}
          </ExamLine>
        ))}
      </ul>
    </Panel>
  );
}

function Shortcuts() {
  const items = [
    { href: "/teacher/exams/new", label: "Créer un examen", icon: FilePlus2 },
    { href: "/teacher/questions", label: "Banque de questions", icon: Library },
    { href: "/teacher/exams?filtre=todo", label: "Copies à traiter", icon: PenLine },
    { href: "/teacher/monitoring", label: "Surveillance", icon: Radar },
  ];
  return (
    <nav aria-label="Raccourcis" className="grid grid-cols-2 gap-2">
      {items.map(({ href, label, icon: Icon }) => (
        <Link key={href} href={href} className="flex min-h-14 items-center gap-3 rounded-sheet border border-seyes bg-white px-4 text-[0.9375rem] font-semibold text-ink-deep transition-colors hover:border-ink/50 hover:text-ink">
          <Icon className="size-5 shrink-0 text-ink" aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}

function Overview() {
  const exams = useExams();
  if (exams.isPending) return <Skeleton lines={8} label="Chargement de vos examens…" />;
  if (exams.isError) return <Notice tone="error" title="Impossible de charger vos examens.">{exams.error.message}</Notice>;
  const all = exams.data;
  if (all.length === 0) {
    return (
      <div className="flex flex-col gap-6">
        <EmptyState
          icon={ClipboardList}
          title="Vous n'avez pas encore d'examen."
          action={
            <div className="flex flex-wrap justify-center gap-3">
              <ButtonLink href="/teacher/questions" variant="secondary"><Library className="size-4" /> Rédiger des questions</ButtonLink>
              <ButtonLink href="/teacher/exams/new"><Plus className="size-4" /> Créer un examen</ButtonLink>
            </div>
          }
        >
          Rédigez quelques questions dans votre banque, puis créez un examen : il reste en brouillon tant que vous ne le publiez pas.
        </EmptyState>
      </div>
    );
  }
  const grade = all.reduce((n, e) => n + e.pending_reviews, 0);
  const signals = all.reduce((n, e) => n + e.open_incidents, 0);
  const publish = all.filter(toPublish).length;
  const open = all.filter((e) => e.phase === "open").length;

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="a-faire">
        <h2 id="a-faire" className="mb-3">À faire</h2>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat value={grade} label={grade > 1 ? "réponses à corriger" : "réponse à corriger"} tone={grade ? "attention" : undefined} href="/teacher/exams?filtre=todo" />
          <Stat value={publish} label={publish > 1 ? "résultats à publier" : "résultat à publier"} tone={publish ? "attention" : undefined} href="/teacher/exams?filtre=todo" />
          <Stat value={signals} label={signals > 1 ? "signaux à examiner" : "signal à examiner"} tone={signals ? "attention" : undefined} href="/teacher/monitoring" />
          <Stat value={open} label={open > 1 ? "examens ouverts" : "examen ouvert"} href="/teacher/monitoring" />
        </div>
      </section>
      <div className="grid gap-6 xl:grid-cols-[1fr_22rem]">
        <div className="flex flex-col gap-6">
          <Agenda exams={all} />
          <Grading exams={all} />
        </div>
        <div className="flex flex-col gap-6">
          <Shortcuts />
          <Drafts exams={all} />
          {signals > 0 && (
            <Link href="/teacher/monitoring" className="flex items-center gap-2 text-sm font-semibold text-ink hover:underline">
              <Badge tone="warning">{plural(signals, "signal", "signaux")}</Badge> à examiner dans la surveillance <ArrowRight className="size-4" />
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

export default function TeacherHome() {
  const me = useMe().data;
  return (
    <AppShell area="teacher">
      <PageHeader
        title={me ? `Bonjour ${me.user.first_name}` : "Espace enseignant"}
        description="Ce qui vous attend aujourd'hui : corrections, examens en cours, brouillons."
        actions={
          <ButtonLink href="/teacher/exams/new">
            <Plus className="size-4" /> Nouvel examen
          </ButtonLink>
        }
      />
      <Overview />
    </AppShell>
  );
}
