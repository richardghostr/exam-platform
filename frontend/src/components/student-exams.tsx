"use client";

import clsx from "clsx";
import { Camera, Clock, KeyRound, Maximize, MonitorSmartphone, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { flushSync } from "react-dom";
import { api, ApiError } from "@/lib/api";
import { ATTEMPT_STATUS_LABEL, type AttemptView, type StudentExam } from "@/lib/exams";
import { formatDuration, formatRelative, formatWindow, plural } from "@/lib/format";
import { describeRules, enterFullscreen, fullscreenSupported } from "@/lib/lockdown";
import { describePolicy } from "@/lib/proctoring";
import { Badge, Button, ButtonLink, Checkbox, Dialog, Notice } from "./ui";

/** Conditions particulières de l'épreuve, en pastilles : visibles avant même d'ouvrir la préparation. */
function Conditions({ exam }: { exam: StudentExam }) {
  const p = exam.proctoring;
  const tags: [React.ComponentType<{ className?: string }>, string][] = [];
  if (p.enabled) tags.push([ShieldCheck, "Surveillé"]);
  if (p.camera || p.microphone) tags.push([Camera, [p.camera && "Caméra", p.microphone && "micro"].filter(Boolean).join(" et ")]);
  if (p.fullscreen_required) tags.push([Maximize, "Plein écran"]);
  if (p.exit_code_required) tags.push([KeyRound, "Sortie par code"]);
  if (!tags.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Conditions de l'épreuve">
      {tags.map(([Icon, label]) => (
        <li key={label}>
          <Badge tone="ink">
            <Icon className="size-3.5" aria-hidden /> {label}
          </Badge>
        </li>
      ))}
    </ul>
  );
}

/** Ce que l'appareil doit permettre, vérifié avant de commencer (pas de promesse que le navigateur ne tiendrait pas). */
function deviceProblem(exam: StudentExam): string | null {
  if (exam.proctoring.fullscreen_required && !fullscreenSupported()) {
    return "Cet examen exige le plein écran, que ce navigateur ne permet pas (c'est le cas de Safari sur iPhone). Passez-le sur un ordinateur, ou avec Chrome, Edge ou Firefox.";
  }
  if ((exam.proctoring.camera || exam.proctoring.microphone) && !navigator.mediaDevices?.getUserMedia) {
    return "Cet examen demande la caméra ou le micro, auxquels ce navigateur ne donne pas accès. Utilisez un navigateur récent sur un appareil équipé.";
  }
  return null;
}

/** Préparation : durée, règlement, surveillance, appareil, consentement. Le départ se fait ici. */
function Preparation({ exam, open, onClose }: { exam: StudentExam; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const supervised = exam.proctoring.enabled;
  const devices = exam.proctoring.camera || exam.proctoring.microphone;
  const rules = describeRules(exam.proctoring);
  const needsAck = supervised || rules.length > 0;
  const problem = open ? deviceProblem(exam) : null;

  async function start() {
    setError(null);
    // Le plein écran doit être demandé dans le geste de l'utilisateur, avant tout appel réseau.
    if (exam.proctoring.fullscreen_required && !(await enterFullscreen())) {
      setError("Le plein écran n'a pas été accordé : l'examen ne peut pas commencer. Réessayez et acceptez le plein écran.");
      return;
    }
    setPending(true);
    try {
      const a = await api<AttemptView>(`/student/exams/${exam.id}/attempts`, { method: "POST", body: { proctoring_consent: supervised && consent } });
      // Fermer la fenêtre avant de quitter la page : la page de la liste reste montée (masquée) après la navigation.
      flushSync(onClose);
      // Caméra ou micro : chargement complet, pour que l'autorisation d'accès aux appareils (Permissions-Policy)
      // de la page de passage s'applique ; ailleurs, ils restent interdits.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- chargement complet voulu
      if (devices) window.location.assign(`/student/attempts/${a.id}`);
      else router.push(`/student/attempts/${a.id}`);
    } catch (e) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      setError(e instanceof ApiError ? e.message : "Impossible de commencer l'examen. Vérifiez votre connexion et réessayez.");
      setPending(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title={exam.title}
      description={`${exam.subject_name ? `${exam.subject_name} · ` : ""}${exam.teacher_name}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Plus tard</Button>
          <Button onClick={start} pending={pending} disabled={Boolean(problem) || (needsAck && !consent)}>
            {exam.attempts_used ? "Nouvelle tentative" : "Commencer l'examen"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <dl className="grid grid-cols-3 gap-3 rounded-sheet bg-paper-deep p-4 text-center">
          <div>
            <dt className="text-sm text-graphite">Durée</dt>
            <dd className="figure text-xl text-ink-deep">{formatDuration(exam.duration_minutes)}</dd>
          </div>
          <div>
            <dt className="text-sm text-graphite">Questions</dt>
            <dd className="figure text-xl text-ink-deep">{exam.question_count}</dd>
          </div>
          <div>
            <dt className="text-sm text-graphite">Tentative</dt>
            <dd className="figure text-xl text-ink-deep">
              {exam.attempts_used + 1}/{exam.max_attempts}
            </dd>
          </div>
        </dl>

        <div className="text-[0.9375rem]">
          <p className="flex gap-2 text-ink-deep">
            <Clock className="mt-0.5 size-4 shrink-0 text-ink" aria-hidden />
            Le chronomètre démarre dès que vous commencez et ne s&apos;arrête pas si vous quittez la page. Vos réponses sont enregistrées au fil de l&apos;eau :
            en cas de coupure, revenez ici pour reprendre.
          </p>
        </div>

        {rules.length > 0 && (
          <section>
            <h3 className="font-sans text-[0.9375rem] font-bold">Règlement de l&apos;examen</h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-graphite">
              {rules.map((line) => <li key={line}>{line}</li>)}
            </ul>
            <p className="mt-2 text-sm text-graphite">
              Une page web ne peut pas verrouiller votre ordinateur : ces règles limitent ce que permet la page, et les sorties sont signalées à votre enseignant.
            </p>
          </section>
        )}

        {supervised && (
          <section>
            <h3 className="font-sans text-[0.9375rem] font-bold">Cet examen est surveillé.</h3>
            <p className="mt-1 text-graphite">Pendant l&apos;épreuve sont observés :</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-graphite">
              {describePolicy(exam.proctoring).map((line) => <li key={line}>{line}</li>)}
            </ul>
            <p className="mt-2 text-sm text-graphite">
              Aucune image ni aucun son n&apos;est enregistré ou envoyé. Un signal n&apos;est pas une accusation : votre enseignant examine chacun d&apos;eux avant
              toute décision. Ces données sont effacées après la période de recours.
            </p>
          </section>
        )}

        {problem && (
          <Notice tone="warning" title="Cet appareil ne convient pas pour cet examen.">
            <span className="inline-flex gap-2"><MonitorSmartphone className="mt-0.5 size-4 shrink-0" aria-hidden />{problem}</span>
          </Notice>
        )}

        {needsAck && !problem && (
          <div className="rounded-sheet border border-seyes p-3">
            <Checkbox
              label={supervised ? "J'ai lu ces conditions et j'accepte la surveillance de cet examen." : "J'ai lu le règlement de l'examen."}
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
          </div>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Dialog>
  );
}

/** Carte d'un examen : l'essentiel, et une seule action principale selon la situation. */
export function StudentExamCard({ exam, now }: { exam: StudentExam; now: number }) {
  const [preparing, setPreparing] = useState(false);
  const devices = exam.proctoring.camera || exam.proctoring.microphone;
  const left = exam.max_attempts - exam.attempts_used;
  const live = Boolean(exam.in_progress_attempt_id);

  return (
    <li className={clsx("flex flex-col gap-3 rounded-sheet border bg-white p-5", live ? "border-ink shadow-[inset_3px_0_0_var(--color-ink)]" : "border-seyes")}>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <h3 className="break-words">{exam.title}</h3>
          <p className="mt-0.5 text-sm text-graphite">
            {[exam.subject_name, exam.teacher_name].filter(Boolean).join(" · ")}
          </p>
        </div>
        {live ? <Badge tone="done" dot>En cours</Badge> : exam.phase === "scheduled" ? <Badge tone="ink">À venir</Badge> : null}
      </div>

      <p className="text-sm text-ink-deep">
        <span className="figure">{formatDuration(exam.duration_minutes)}</span> · {plural(exam.question_count, "question")} · {formatWindow(exam.opens_at, exam.closes_at)}
        {exam.max_attempts > 1 && exam.phase !== "closed" && <span className="text-graphite"> · {plural(left, "tentative restante", "tentatives restantes")}</span>}
      </p>

      <Conditions exam={exam} />

      {exam.results.length > 0 && (
        <ul className="flex flex-col gap-2 border-t border-seyes-soft pt-3 text-sm">
          {exam.results.map((r) => (
            <li key={r.attempt_id} className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-graphite">
                {exam.results.length > 1 && `Tentative ${r.number} · `}Remise {r.submitted_at ? formatRelative(r.submitted_at, now) : ""}
              </span>
              {r.result_available ? (
                <ButtonLink href={`/student/attempts/${r.attempt_id}/result`} variant="secondary" size="sm">Voir mon résultat</ButtonLink>
              ) : (
                <span className="text-graphite">{r.status === "voided" ? ATTEMPT_STATUS_LABEL.voided : "En attente de correction et de publication"}</span>
              )}
            </li>
          ))}
        </ul>
      )}

      {(live || exam.can_start || exam.phase === "scheduled") && (
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {live ? (
            <ButtonLink href={`/student/attempts/${exam.in_progress_attempt_id}`} reload={devices}>Reprendre l&apos;examen</ButtonLink>
          ) : exam.can_start ? (
            <>
              <Button onClick={() => setPreparing(true)}>{exam.attempts_used ? "Nouvelle tentative" : "Commencer l'examen"}</Button>
              <span className="text-sm text-graphite">Ferme {formatRelative(exam.closes_at, now)}</span>
            </>
          ) : (
            <p className="text-sm text-graphite">Ouvre {formatRelative(exam.opens_at, now)}.</p>
          )}
        </div>
      )}
      {exam.can_start && <Preparation exam={exam} open={preparing} onClose={() => setPreparing(false)} />}
    </li>
  );
}
