"use client";

import { Download } from "lucide-react";
import { gradebookUrl, useExamAnalytics, type ExamAnalytics } from "@/lib/analytics";
import { points, TYPE_LABELS, type ExamDetail } from "@/lib/exams";
import { Badge, EmptyState, FigureRow, Loading, Notice } from "./ui";

const pct = (x: number | null, digits = 0) => (x === null ? "—" : `${(x * 100).toFixed(digits).replace(".", ",")} %`);
const num = (x: number | null) => (x === null ? "—" : points(x));
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? "s" : ""}`;

/** Statistiques réelles de l'examen et relevé de notes. Rien n'est extrapolé : sans donnée, « — ». */
export function ExamAnalyticsPanel({ exam }: { exam: ExamDetail }) {
  const q = useExamAnalytics(exam.id);
  return (
    <div className="flex flex-col gap-10">
      <Exports examId={exam.id} />
      {q.isPending ? <Loading /> : q.isError ? <Notice tone="error">{q.error.message}</Notice> : <Body data={q.data} />}
    </div>
  );
}

function Exports({ examId }: { examId: string }) {
  return (
    <section aria-labelledby="releve" className="flex flex-wrap items-center gap-3">
      <h2 id="releve" className="mr-2 text-lg">Relevé de notes</h2>
      {(["xlsx", "csv"] as const).map((f) => (
        <a
          key={f}
          href={gradebookUrl(examId, f)}
          download
          className="inline-flex min-h-10 items-center gap-2 rounded-control border border-seyes bg-white px-4 font-semibold text-ink-deep hover:border-ink hover:text-ink"
        >
          <Download className="size-4" /> Télécharger ({f === "xlsx" ? "Excel" : "CSV"})
        </a>
      ))}
      <p className="w-full text-sm text-graphite">
        Un étudiant par ligne, absents compris ; une copie encore à corriger n&apos;a pas de note. Le fichier contient des
        données personnelles : chaque téléchargement est tracé.
      </p>
    </section>
  );
}

function Body({ data }: { data: ExamAnalytics }) {
  const s = data.summary;
  if (s.graded === 0) {
    return (
      <EmptyState title="Aucune copie entièrement corrigée pour l'instant.">
        {s.submitted > 0
          ? `${plural(s.submitted, "copie")} remise${s.submitted > 1 ? "s" : ""}, dont ${s.pending} avec des réponses à corriger. Les statistiques portent sur les copies entièrement corrigées.`
          : "Les statistiques apparaîtront quand des copies auront été remises et corrigées."}
      </EmptyState>
    );
  }
  return (
    <>
      <div className="grid gap-10 md:grid-cols-2">
        <section aria-labelledby="participation">
          <h2 id="participation" className="mb-3">Participation</h2>
          <FigureRow value={s.assigned} label={s.assigned > 1 ? "étudiants attribués" : "étudiant attribué"} />
          <FigureRow value={s.submitted} label={`${s.submitted > 1 ? "ont" : "a"} remis une copie (la dernière est retenue)`} />
          <FigureRow value={s.graded} label={`${s.graded > 1 ? "copies entièrement corrigées" : "copie entièrement corrigée"} : base des statistiques`} />
          {s.pending > 0 && <FigureRow value={s.pending} label={s.pending > 1 ? "copies avec des réponses à corriger, non comptées" : "copie avec des réponses à corriger, non comptée"} tone="attention" />}
        </section>
        <section aria-labelledby="notes">
          <h2 id="notes" className="mb-3">Notes sur {points(s.max_points)}</h2>
          <FigureRow value={num(s.mean)} label="moyenne" />
          <FigureRow value={num(s.median)} label="médiane" />
          <FigureRow value={num(s.stdev)} label="écart-type" />
          <FigureRow value={num(s.min)} label="note la plus basse" />
          <FigureRow value={num(s.max)} label="note la plus haute" />
          <FigureRow value={pct(s.pass_rate)} label={`des copies atteignent le seuil de réussite (${s.passing_score_pct} %)`} />
        </section>
      </div>
      <Histogram bins={s.distribution.bins} threshold={s.passing_score_pct} />
      <Questions data={data} />
      {data.ai.pairs > 0 && <AIReliability ai={data.ai} />}
    </>
  );
}

function Histogram({ bins, threshold }: { bins: number[]; threshold: number }) {
  const top = Math.max(...bins, 1);
  const total = bins.reduce((a, b) => a + b, 0);
  return (
    <section aria-labelledby="repartition">
      <h2 id="repartition" className="mb-1">Répartition des notes</h2>
      <p className="mb-10 text-sm text-graphite">Nombre de copies par tranche de 10 % de la note maximale. Trait rouge : seuil de réussite.</p>
      <div className="relative max-w-2xl">
        <div className="flex h-44 items-end gap-0.5 border-b border-graphite-soft" role="list" aria-label="Répartition des notes">
          {bins.map((n, i) => {
            const label = `${i * 10} à ${i === 9 ? "100" : (i + 1) * 10} % : ${plural(n, "copie")}${total ? ` (${Math.round((100 * n) / total)} %)` : ""}`;
            return (
              <div key={i} role="listitem" tabIndex={0} aria-label={label} className="group relative flex h-full flex-1 flex-col items-center justify-end outline-none">
                {n > 0 && <span className="figure mb-1 text-sm text-ink-deep">{n}</span>}
                <div className="w-full rounded-t-[4px] bg-[#3355c2] group-hover:bg-ink-deep group-focus-visible:bg-ink-deep" style={{ height: `${(100 * n) / top}%`, minHeight: n ? 2 : 0 }} />
                <span role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-control bg-ink-deep px-2 py-1 text-xs text-white group-hover:block group-focus-visible:block">
                  {label}
                </span>
              </div>
            );
          })}
        </div>
        <div aria-hidden className="absolute bottom-0 top-0 w-0.5 bg-margin" style={{ left: `${threshold}%` }} />
        <div aria-hidden className="mt-1 flex justify-between text-xs text-graphite">
          {[0, 20, 40, 60, 80, 100].map((t) => <span key={t}>{t} %</span>)}
        </div>
      </div>
    </section>
  );
}

function Questions({ data }: { data: ExamAnalytics }) {
  return (
    <section aria-labelledby="par-question">
      <h2 id="par-question" className="mb-1">Analyse par question</h2>
      <p className="mb-4 max-w-3xl text-sm text-graphite">
        <strong>Réussite</strong> : part moyenne des points obtenus. <strong>Discrimination</strong> : corrélation entre la
        question et le reste de l&apos;épreuve. Proche de 0 ou négative, la question ne distingue pas les étudiants qui
        maîtrisent le sujet : énoncé ambigu ou corrigé à vérifier. Elle n&apos;est calculée qu&apos;à partir de 5 copies.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-left text-sm">
          <thead className="border-b border-seyes text-graphite">
            <tr>
              <th className="py-2 pr-3 font-semibold">N°</th>
              <th className="py-2 pr-3 font-semibold">Question</th>
              <th className="py-2 pr-3 text-right font-semibold">Réussite</th>
              <th className="py-2 pr-3 text-right font-semibold">Discrimination</th>
              <th className="py-2 text-right font-semibold">Sans réponse</th>
            </tr>
          </thead>
          <tbody>
            {data.questions.map((q) => (
              <tr key={q.question_id} className="border-b border-seyes-soft align-top">
                <td className="figure py-3 pr-3">{q.number}</td>
                <td className="py-3 pr-3">
                  <p className="line-clamp-2 text-ink-deep">{q.stem}</p>
                  <p className="text-graphite">{TYPE_LABELS[q.type]} · {points(q.points)} pt</p>
                  {q.options.length > 0 && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-ink">Choix des étudiants</summary>
                      <ul className="mt-1 flex flex-col gap-0.5">
                        {q.options.map((o) => (
                          <li key={o.id}>
                            <span className="figure inline-block w-8 text-right">{o.chosen}</span> {o.text}
                            {o.correct && <span className="ml-1 font-semibold text-valid">(bonne réponse)</span>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td className="figure py-3 pr-3 text-right">{pct(q.success)}</td>
                <td className="py-3 pr-3 text-right">
                  <span className="figure">{q.discrimination === null ? "—" : q.discrimination.toFixed(2).replace(".", ",")}</span>
                  {q.discrimination !== null && q.discrimination < 0.2 && <span className="ml-2"><Badge tone="attention">À revoir</Badge></span>}
                </td>
                <td className="figure py-3 text-right">{q.blank}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function AIReliability({ ai }: { ai: ExamAnalytics["ai"] }) {
  const bias = ai.mean_gap ?? 0;
  return (
    <section aria-labelledby="fiabilite" className="max-w-2xl">
      <h2 id="fiabilite" className="mb-1">Fiabilité des suggestions IA</h2>
      <p className="mb-3 text-sm text-graphite">Comparaison entre chaque suggestion IA et la note que vous avez posée ensuite sur la même réponse.</p>
      <FigureRow value={ai.pairs} label={ai.pairs > 1 ? "suggestions suivies d'une note de l'enseignant" : "suggestion suivie d'une note de l'enseignant"} />
      <FigureRow value={num(ai.mean_abs_gap)} label="écart moyen, en points" />
      <FigureRow value={pct(ai.within_10pct)} label="suggestions à moins de 10 % du barème de votre note" />
      <FigureRow
        value={`${bias > 0 ? "+" : ""}${num(ai.mean_gap)}`}
        label={bias > 0 ? "en moyenne, l'IA note plus large que vous" : bias < 0 ? "en moyenne, l'IA note plus sévèrement que vous" : "aucun biais moyen"}
      />
    </section>
  );
}
