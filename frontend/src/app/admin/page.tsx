"use client";

import { ArrowRight, UserPlus, Users } from "lucide-react";
import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { PhaseBadge } from "@/components/exam-table";
import { BarChart, ButtonLink, EmptyState, Meter, Notice, PageHeader, Panel, Skeleton, SplitBar, Stat } from "@/components/ui";
import { useExams, type ExamSummary } from "@/lib/exams";
import { formatRelative, formatShortDate, plural } from "@/lib/format";
import { useOrgStats, type OrgStats } from "@/lib/org";
import { useMe } from "@/lib/session";
import { useNow } from "@/lib/use-now";

function Priorities({ stats, exams }: { stats: OrgStats; exams: ExamSummary[] }) {
  const toGrade = exams.reduce((n, e) => n + e.pending_reviews, 0);
  const open = exams.filter((e) => e.phase === "open");
  const composing = open.reduce((n, e) => n + e.in_progress, 0);
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat value={toGrade} label={toGrade > 1 ? "réponses à corriger" : "réponse à corriger"} tone={toGrade ? "attention" : undefined} hint="Copies remises, rédactions non notées" href="/admin/exams" />
      <Stat
        value={stats.open_incidents}
        label={stats.open_incidents > 1 ? "signaux à examiner" : "signal à examiner"}
        tone={stats.open_incidents ? "attention" : undefined}
        hint="Surveillance : jamais une preuve à elle seule"
        href="/admin/monitoring"
      />
      <Stat value={open.length} label={open.length > 1 ? "examens ouverts" : "examen ouvert"} hint="Accessibles aux étudiants maintenant" href="/admin/monitoring" />
      <Stat value={composing} label={composing > 1 ? "copies en cours" : "copie en cours"} hint="Étudiants en train de composer" href="/admin/monitoring" />
    </div>
  );
}

function Activity({ stats }: { stats: OrgStats }) {
  const started = stats.activity.reduce((n, d) => n + d.started, 0);
  const submitted = stats.activity.reduce((n, d) => n + d.submitted, 0);
  return (
    <Panel
      title="Copies remises par jour"
      description={`30 derniers jours : ${plural(started, "copie commencée", "copies commencées")}, ${plural(submitted, "copie remise", "copies remises")}.`}
    >
      <BarChart
        title="Copies remises par jour sur les 30 derniers jours"
        data={stats.activity.map((d) => ({ key: d.day, label: String(Number(d.day.slice(8))), full: formatShortDate(`${d.day}T12:00:00Z`), value: d.submitted }))}
        unit={(n) => plural(n, "copie remise", "copies remises")}
        labelEvery={5}
        empty="Aucune copie remise ces 30 derniers jours. Le graphique se remplira dès les premiers examens passés."
      />
    </Panel>
  );
}

function People({ stats }: { stats: OrgStats }) {
  const { members } = stats;
  const total = members.org_admin + members.teacher + members.student;
  return (
    <Panel title="Effectifs" action={<Link href="/admin/members" className="text-sm font-semibold text-ink hover:underline">Gérer</Link>}>
      <dl className="grid grid-cols-3 gap-3 border-b border-seyes-soft pb-4">
        {[
          ["Étudiants", members.student],
          ["Enseignants", members.teacher],
          ["Admin.", members.org_admin],
        ].map(([label, n]) => (
          <div key={label}>
            <dt className="text-sm text-graphite">{label}</dt>
            <dd className="figure text-2xl text-ink-deep">{n}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 space-y-4">
        <div>
          <p className="mb-1.5 text-sm text-ink-deep">Connectés au moins une fois en 30 jours</p>
          <Meter value={stats.active_members_30d} max={total} label="Membres actifs sur 30 jours" />
        </div>
        <p className="text-sm text-graphite">
          <span className="figure font-semibold text-ink-deep">{stats.new_members_30d}</span> {stats.new_members_30d > 1 ? "nouveaux membres" : "nouveau membre"} sur la période.
        </p>
      </div>
    </Panel>
  );
}

function ExamStates({ exams }: { exams: ExamSummary[] }) {
  const count = (p: ExamSummary["phase"]) => exams.filter((e) => e.phase === p).length;
  return (
    <Panel title="Examens par état" description="Hors archives." action={<Link href="/admin/exams" className="text-sm font-semibold text-ink hover:underline">Tous les examens</Link>}>
      <SplitBar
        label="Examens par état"
        parts={[
          { key: "draft", label: "Brouillons", value: count("draft"), className: "bg-seyes" },
          { key: "scheduled", label: "Programmés", value: count("scheduled"), className: "bg-ink/45" },
          { key: "open", label: "Ouverts", value: count("open"), className: "bg-ink" },
          { key: "closed", label: "Fermés", value: count("closed"), className: "bg-graphite-soft" },
        ]}
      />
    </Panel>
  );
}

function Deadlines({ exams }: { exams: ExamSummary[] }) {
  const now = useNow();
  const upcoming = exams
    .filter((e) => e.phase === "open" || e.phase === "scheduled")
    .map((e) => ({ e, at: e.phase === "open" ? e.closes_at : e.opens_at }))
    .sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime())
    .slice(0, 6);
  return (
    <Panel title="Prochaines échéances" flush>
      {upcoming.length === 0 ? (
        <p className="px-5 pb-5 text-sm text-graphite">Aucun examen ouvert ni programmé.</p>
      ) : (
        <ul className="divide-y divide-seyes-soft border-t border-seyes-soft">
          {upcoming.map(({ e, at }) => (
            <li key={e.id}>
              <Link href={`/admin/exams/${e.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-paper">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-ink-deep">{e.title}</span>
                  <span className="text-sm text-graphite">
                    {e.owner_name} · {e.phase === "open" ? "ferme" : "ouvre"} {formatRelative(at, now)}
                  </span>
                </span>
                <PhaseBadge phase={e.phase} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Overview() {
  const stats = useOrgStats();
  const exams = useExams();
  if (stats.isPending || exams.isPending) {
    return (
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-28" />)}</div>
        <Skeleton lines={6} />
      </div>
    );
  }
  if (stats.isError) return <Notice tone="error" title="Impossible de charger les chiffres de l'établissement.">{stats.error.message}</Notice>;
  if (exams.isError) return <Notice tone="error" title="Impossible de charger les examens.">{exams.error.message}</Notice>;
  const s = stats.data;
  const total = s.members.org_admin + s.members.teacher + s.members.student;

  if (total <= 1) {
    return (
      <EmptyState
        icon={Users}
        title="Votre établissement ne compte encore que vous."
        action={<ButtonLink href="/admin/members"><UserPlus className="size-4" /> Ajouter des membres</ButtonLink>}
      >
        Ajoutez vos enseignants et vos étudiants : ils recevront un e-mail pour activer leur compte.
      </EmptyState>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="a-traiter">
        <h2 id="a-traiter" className="mb-3">À traiter</h2>
        <Priorities stats={s} exams={exams.data} />
      </section>
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_20rem]">
        <Activity stats={s} />
        <People stats={s} />
      </div>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ExamStates exams={exams.data} />
        <Deadlines exams={exams.data} />
      </div>
    </div>
  );
}

export default function AdminHome() {
  const me = useMe().data;
  return (
    <AppShell area="admin">
      <PageHeader
        title={me?.active_organization?.name ?? "Administration"}
        description="Vue d'ensemble de votre établissement : ce qui attend une intervention, puis l'activité."
        actions={
          <ButtonLink href="/admin/exams" variant="secondary">
            Examens <ArrowRight className="size-4" />
          </ButtonLink>
        }
      />
      <Overview />
    </AppShell>
  );
}
