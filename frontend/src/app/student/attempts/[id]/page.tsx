"use client";

import clsx from "clsx";
import { Camera, Check, CheckCircle2, ChevronLeft, ChevronRight, Clock, CloudOff, Flag, LogOut, Maximize, Mic, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppShell, useFocusMode } from "@/components/app-shell";
import { WithRouteId } from "@/components/route-id";
import { Logomark } from "@/components/brand";
import { Button, ButtonLink, Dialog, Field, Loading, Notice } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { TYPE_LABELS, points, type AttemptView, type ItemView, type Response } from "@/lib/exams";
import { enterFullscreen, useFullscreen, useLockdown } from "@/lib/lockdown";
import { ProctoringSession, type ProctoringStatus, type SensorState } from "@/lib/proctoring";

type SaveState = "idle" | "pending" | "saved" | "error";
type Entry = { response: Response; flagged: boolean; revision: number; state: SaveState };

const SAVE_DELAY = 700;

function isAnswered(item: ItemView, r: Response): boolean {
  if (item.options.length) return (r.option_ids ?? []).length > 0;
  return Boolean((item.type === "numeric" ? r.value : r.text)?.trim());
}

function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function TakeExam({ id }: { id: string }) {
  const [view, setView] = useState<AttemptView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [index, setIndex] = useState(0);
  const [offset, setOffset] = useState(0); // horloge serveur − horloge locale
  const [now, setNow] = useState(() => Date.now());
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittedBy, setSubmittedBy] = useState<"user" | "timeout" | null>(null);
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const inflight = useRef<Set<Promise<unknown>>>(new Set());
  const entriesRef = useRef(entries);
  const commit = (next: Record<string, Entry>) => {
    entriesRef.current = next;
    setEntries(next);
  };

  // Les mises à jour d'état n'ont lieu qu'au retour de l'API (jamais pendant l'effet lui-même).
  const load = useCallback(
    () =>
      api<AttemptView>(`/student/attempts/${id}`).then(
        (v) => {
          setOffset(new Date(v.server_now).getTime() - Date.now());
          setView(v);
          const init: Record<string, Entry> = {};
          for (const s of v.sections) for (const it of s.items) init[it.question_id] = { response: it.response, flagged: it.flagged, revision: it.client_revision, state: "idle" };
          entriesRef.current = init;
          setEntries(init);
          if (v.status !== "in_progress") setClosedReason("Cette copie a été remise.");
        },
        (e) => setLoadError(e instanceof ApiError ? e.message : "Chargement impossible."),
      ),
    [id],
  );

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Surveillance : démarrée seulement pour une copie en cours d'un examen surveillé, après consentement.
  const proctoring = useRef<ProctoringSession | null>(null);
  const [watch, setWatch] = useState<ProctoringStatus | null>(null);
  const [session, setSession] = useState<ProctoringSession | null>(null);
  const supervised = Boolean(view?.proctoring.enabled && view.proctoring_consent_at && view.status === "in_progress");
  useEffect(() => {
    if (!supervised || !view) return;
    const current = new ProctoringSession(id, view.proctoring, setWatch);
    proctoring.current = current;
    const t = setTimeout(() => {
      current.start();
      setSession(current);
    }, 0);
    return () => {
      clearTimeout(t);
      void current.stop();
      proctoring.current = null;
    };
    // `view` change à chaque rechargement ; la session ne dépend que de la politique et de l'état de la copie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supervised, id]);

  // La copie a été remise d'office par le serveur (limite de sorties) : recharger son état réel.
  useEffect(() => {
    if (watch?.closed) void load();
  }, [watch?.closed, load]);

  const items = useMemo(() => view?.sections.flatMap((s) => s.items.map((it) => ({ ...it, section: s.title }))) ?? [], [view]);
  const remaining = view ? (new Date(view.deadline_at).getTime() - (now + offset)) / 1000 : 0;
  const open = view?.status === "in_progress" && !closedReason;
  const rules = view?.proctoring;
  const secure = Boolean(rules && (rules.fullscreen_required || rules.block_clipboard || rules.block_context_menu || rules.exit_code_required));
  const blocked = useLockdown({ block_clipboard: Boolean(rules?.block_clipboard), block_context_menu: Boolean(rules?.block_context_menu) }, open);
  const fullscreen = useFullscreen();
  const [exiting, setExiting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  // Salle d'examen : aucune navigation de l'application tant que la copie est ouverte.
  useFocusMode(open);

  const send = useCallback(
    (qid: string) => {
      const e = entriesRef.current[qid];
      if (!e) return;
      const mark = (state: SaveState) => {
        const cur = entriesRef.current;
        // Une réponse plus récente est déjà partie : ne pas écraser son état.
        if (cur[qid].revision !== e.revision) return;
        entriesRef.current = { ...cur, [qid]: { ...cur[qid], state } };
        setEntries(entriesRef.current);
      };
      const p = api(`/student/attempts/${id}/answers/${qid}`, { method: "PUT", body: { response: e.response, flagged: e.flagged, client_revision: e.revision } })
        .then(() => mark("saved"))
        .catch((err) => {
          if (err instanceof ApiError && (err.code === "time_over" || err.code === "attempt_closed")) setClosedReason(err.message);
          mark("error");
        })
        .finally(() => inflight.current.delete(p));
      inflight.current.add(p);
    },
    [id],
  );

  function change(qid: string, patch: Partial<Pick<Entry, "response" | "flagged">>) {
    if (!open) return;
    const prev = entriesRef.current;
    commit({ ...prev, [qid]: { ...prev[qid], ...patch, revision: prev[qid].revision + 1, state: "pending" } });
    clearTimeout(timers.current[qid]);
    timers.current[qid] = setTimeout(() => send(qid), patch.flagged !== undefined ? 0 : SAVE_DELAY);
  }

  const flush = useCallback(async () => {
    for (const [qid, t] of Object.entries(timers.current)) {
      clearTimeout(t);
      delete timers.current[qid];
      send(qid);
    }
    await Promise.allSettled([...inflight.current]);
  }, [send]);

  const submit = useCallback(
    async (auto: boolean) => {
      setSubmitting(true);
      await flush();
      await proctoring.current?.stop();
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
      try {
        await api(`/student/attempts/${id}/submit`, { method: "POST" });
        setSubmittedBy(auto ? "timeout" : "user");
        await load();
      } catch (e) {
        setSubmitting(false);
        setClosedReason(e instanceof ApiError ? e.message : "La remise a échoué. Vos réponses enregistrées sont conservées ; réessayez.");
      }
    },
    [flush, id, load],
  );

  // Fin du temps : remise automatique (le serveur la ferait de toute façon).
  const deadline = view ? new Date(view.deadline_at).getTime() : 0;
  useEffect(() => {
    if (!open || !deadline) return;
    const t = setTimeout(() => submit(true), Math.max(0, deadline - (Date.now() + offset)));
    return () => clearTimeout(t);
  }, [open, deadline, offset, submit]);

  // Quitter avec des sauvegardes en attente, ou pendant une épreuve sécurisée : avertir. Une fermeture
  // accidentelle n'est pas une remise : en revenant sur la page, l'étudiant reprend sa copie.
  const secureRef = useRef(false);
  useEffect(() => {
    secureRef.current = secure && open;
  }, [secure, open]);
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (secureRef.current || Object.values(entriesRef.current).some((x) => x.state === "pending" || x.state === "error")) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // Retour du réseau : renvoyer ce qui a échoué.
  useEffect(() => {
    const retry = () => Object.entries(entriesRef.current).forEach(([qid, e]) => e.state === "error" && send(qid));
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [send]);

  if (loadError) return <div className="mx-auto max-w-xl p-6"><Notice tone="error" title="Impossible d'ouvrir cette copie.">{loadError}</Notice></div>;
  if (!view) return <div className="grid min-h-[60dvh] place-items-center"><Loading label="Ouverture de votre copie…" /></div>;
  if (view.status !== "in_progress") return <Submitted view={view} timeout={submittedBy === "timeout"} />;

  const item = items[index];
  const entry = entries[item.question_id];
  const answered = items.filter((it) => isAnswered(it, entries[it.question_id]?.response ?? {})).length;
  const flagged = items.filter((it) => entries[it.question_id]?.flagged).length;
  const failed = Object.values(entries).some((e) => e.state === "error");
  const saving = Object.values(entries).some((e) => e.state === "pending");
  const total = (new Date(view.deadline_at).getTime() - new Date(view.started_at).getTime()) / 1000;

  return (
    <div className="min-h-dvh bg-paper-deep">
      <ExamBar title={view.title} remaining={remaining} total={total} answered={answered} count={items.length} failed={failed} saving={saving} />

      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-3 py-4 sm:px-6 lg:py-6">
        {closedReason && <Notice tone="error">{closedReason}</Notice>}
        {blocked && (
          <div role="status" className="fixed bottom-4 left-1/2 z-40 -translate-x-1/2 animate-rise rounded-control bg-night px-4 py-2 text-sm text-white shadow-float">{blocked}</div>
        )}
        {rules?.max_exits != null && watch?.exits != null && watch.exits > 0 && (
          <Notice tone={rules.exits_action === "submit" ? "error" : "warning"}>
            Sortie de l&apos;examen détectée ({watch.exits} sur {rules.max_exits} tolérée{rules.max_exits > 1 ? "s" : ""}).{" "}
            {rules.exits_action === "submit"
              ? "Au-delà, votre copie sera remise d'office, avec les réponses déjà enregistrées."
              : "Votre enseignant en est informé ; ce n'est pas une accusation."}
          </Notice>
        )}
        {supervised && watch && <WatchPanel status={watch} session={session} camera={view.proctoring.camera} microphone={view.proctoring.microphone} />}

        <div className="grid items-start gap-4 lg:grid-cols-[1fr_17rem] lg:gap-6">
          <article
            aria-labelledby="enonce"
            className={clsx(
              "relative overflow-hidden rounded-sheet border border-seyes bg-white shadow-[0_1px_2px_rgb(16_25_54/0.05)]",
              rules?.block_clipboard && "select-none [&_input]:select-text [&_textarea]:select-text",
            )}
          >
            {view.proctoring.fullscreen_required && !fullscreen && (
              <div className="absolute inset-0 z-[5] flex flex-col items-center justify-center gap-4 bg-white p-6 text-center">
                <Maximize className="size-8 text-ink" aria-hidden />
                <p className="max-w-sm">
                  Cet examen se passe en plein écran. Les questions s&apos;affichent dès que vous y êtes
                  {supervised && view.proctoring.browser ? " ; chaque sortie est signalée à votre enseignant" : ""}. Vos réponses et le chronomètre continuent.
                </p>
                <Button onClick={() => void enterFullscreen()}>Passer en plein écran</Button>
              </div>
            )}
            {/* La marge rouge de la copie : le signe distinctif de la feuille d'examen. */}
            <div className="border-l-2 border-margin/70 sm:ml-10">
              <div className="px-5 pt-5 pb-6 sm:px-8 sm:pt-7">
                {index === 0 && view.instructions && (
                  <div className="mb-6 rounded-sheet bg-paper-deep px-4 py-3 text-[0.9375rem] whitespace-pre-wrap text-ink-deep">
                    <p className="mb-1 font-semibold">Consignes</p>
                    {view.instructions}
                  </div>
                )}
                <p className="text-sm text-graphite">
                  {item.section && <span className="font-semibold text-ink-deep">{item.section} · </span>}
                  Question <span className="figure">{index + 1}</span> sur <span className="figure">{items.length}</span> · {TYPE_LABELS[item.type]} ·{" "}
                  <span className="figure">{points(item.points)}</span> pt{item.points > 1 ? "s" : ""}
                </p>
                <h2 id="enonce" className="mt-3 mb-6 font-sans text-[1.1875rem] leading-relaxed font-normal whitespace-pre-wrap text-ink-deep">{item.stem}</h2>
                <AnswerInput item={item} response={entry.response} disabled={!open} onChange={(response) => change(item.question_id, { response })} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-seyes-soft bg-paper px-5 py-3 sm:px-8">
                <label className={clsx("inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-control px-2 text-sm", entry.flagged ? "font-semibold text-margin" : "text-ink-deep")}>
                  <input type="checkbox" checked={entry.flagged} disabled={!open} onChange={(e) => change(item.question_id, { flagged: e.target.checked })} className="size-4 accent-margin" />
                  <Flag className="size-4" aria-hidden />
                  Marquer pour y revenir
                </label>
                <div className="flex gap-2">
                  <Button variant="secondary" disabled={index === 0} onClick={() => setIndex(index - 1)}>
                    <ChevronLeft className="size-4" aria-hidden /> Précédente
                  </Button>
                  {index < items.length - 1 ? (
                    <Button onClick={() => setIndex(index + 1)}>
                      Suivante <ChevronRight className="size-4" aria-hidden />
                    </Button>
                  ) : (
                    <Button onClick={() => setConfirming(true)} disabled={!open}>Terminer</Button>
                  )}
                </div>
              </div>
            </div>
          </article>

          <aside aria-label="Navigation dans la copie" className="flex flex-col gap-4 lg:sticky lg:top-24">
            <section className="rounded-sheet border border-seyes bg-white p-4">
              <h2 className="font-sans text-[0.9375rem] font-bold">Vos réponses</h2>
              <p className="mt-0.5 text-sm text-graphite">
                <span className="figure text-ink-deep">{answered}</span> répondue{answered > 1 ? "s" : ""} · <span className="figure text-ink-deep">{items.length - answered}</span> sans réponse
                {flagged > 0 && <> · <span className="figure text-margin">{flagged}</span> à revoir</>}
              </p>
              <ol className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(2.5rem,1fr))] gap-1.5">
                {items.map((it, i) => {
                  const e = entries[it.question_id];
                  const done = isAnswered(it, e?.response ?? {});
                  return (
                    <li key={it.question_id}>
                      <button
                        type="button"
                        onClick={() => setIndex(i)}
                        aria-current={i === index || undefined}
                        aria-label={`Question ${i + 1}${done ? ", répondue" : ", sans réponse"}${e?.flagged ? ", marquée pour y revenir" : ""}`}
                        className={clsx(
                          "figure relative grid h-10 w-full place-items-center rounded-control text-sm transition-colors",
                          done ? "bg-ink text-white hover:bg-ink-hover" : "border border-dashed border-graphite-soft/60 bg-white text-ink-deep hover:border-ink",
                          i === index && "ring-2 ring-ink ring-offset-2",
                        )}
                      >
                        {i + 1}
                        {e?.flagged && <Flag className="absolute -top-1.5 -right-1.5 size-3.5 fill-margin text-margin" aria-hidden />}
                      </button>
                    </li>
                  );
                })}
              </ol>
              <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-graphite" aria-hidden>
                <li className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm bg-ink" /> répondue</li>
                <li className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm border border-dashed border-graphite-soft" /> sans réponse</li>
                <li className="inline-flex items-center gap-1.5"><Flag className="size-3 fill-margin text-margin" /> à revoir</li>
              </ul>
            </section>
            <Button onClick={() => setConfirming(true)} pending={submitting} disabled={!open} className="w-full">
              Remettre ma copie
            </Button>
            <p className="px-1 text-sm text-graphite">Vos réponses sont enregistrées au fil de l&apos;eau. En cas de coupure, revenez sur cette page : vous reprendrez où vous en étiez.</p>
            {view.proctoring.exit_code_required && (
              <Button variant="danger" onClick={() => setExiting(true)} disabled={!open} className="w-full">
                <LogOut className="size-4" /> Quitter l&apos;examen
              </Button>
            )}
          </aside>
        </div>
      </div>

      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title="Remettre votre copie ?"
        description="Une fois remise, votre copie ne peut plus être modifiée."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirming(false)}>Continuer à composer</Button>
            <Button
              pending={submitting}
              onClick={() => {
                setConfirming(false);
                void submit(false);
              }}
            >
              Remettre définitivement
            </Button>
          </>
        }
      >
        <dl className="grid grid-cols-3 gap-3 text-center">
          <div className="rounded-sheet bg-paper-deep p-3">
            <dt className="text-sm text-graphite">Répondues</dt>
            <dd className="figure text-2xl text-ink-deep">{answered}</dd>
          </div>
          <div className={clsx("rounded-sheet p-3", items.length - answered ? "bg-amber-soft" : "bg-paper-deep")}>
            <dt className="text-sm text-graphite">Sans réponse</dt>
            <dd className="figure text-2xl text-ink-deep">{items.length - answered}</dd>
          </div>
          <div className={clsx("rounded-sheet p-3", flagged ? "bg-margin-soft" : "bg-paper-deep")}>
            <dt className="text-sm text-graphite">À revoir</dt>
            <dd className="figure text-2xl text-ink-deep">{flagged}</dd>
          </div>
        </dl>
        {(items.length - answered > 0 || flagged > 0) && (
          <p className="mt-4 text-sm text-graphite">Il vous reste {formatClock(remaining)} : vous pouvez encore revenir sur ces questions.</p>
        )}
      </Dialog>

      {exiting && (
        <ExitDialog
          attemptId={id}
          beforeExit={async () => {
            await flush();
          }}
          onCancel={() => setExiting(false)}
          onExited={async () => {
            await proctoring.current?.stop();
            if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined);
            setExiting(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

/** Barre de la salle d'examen : titre, état d'enregistrement, progression, temps restant. Rien d'autre. */
function ExamBar({ title, remaining, total, answered, count, failed, saving }: { title: string; remaining: number; total: number; answered: number; count: number; failed: boolean; saving: boolean }) {
  const urgent = remaining < 300;
  const elapsed = total > 0 ? Math.min(100, Math.max(0, ((total - remaining) / total) * 100)) : 0;
  return (
    <header className="sticky top-0 z-30 border-b border-seyes bg-white">
      <div className="mx-auto flex max-w-6xl items-center gap-3 px-3 py-2.5 sm:gap-5 sm:px-6">
        <Logomark className="hidden size-7 sm:block" outlined />
        <div className="min-w-0 flex-1">
          <h1 className="truncate font-serif text-base sm:text-lg">{title}</h1>
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-graphite" aria-live="polite">
            <span>{answered}/{count} réponses</span>
            <span aria-hidden>·</span>
            {failed ? (
              <span className="inline-flex items-center gap-1 text-margin"><CloudOff className="size-3.5" aria-hidden /> échec d&apos;enregistrement, nouvelle tentative au retour du réseau</span>
            ) : saving ? (
              <span className="inline-flex items-center gap-1"><span className="size-3 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden /> enregistrement…</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-valid"><Check className="size-3.5" aria-hidden /> tout est enregistré</span>
            )}
          </p>
        </div>
        <div
          className={clsx("flex shrink-0 items-center gap-2 rounded-sheet px-3 py-1.5", urgent ? "bg-margin-soft text-margin" : "bg-paper-deep text-ink-deep")}
          role="timer"
          aria-label={`Temps restant : ${formatClock(remaining)}`}
        >
          <Clock className="size-4" aria-hidden />
          <span className="figure text-lg sm:text-xl">{formatClock(remaining)}</span>
        </div>
      </div>
      {/* Temps écoulé : une ligne fine, sans compte à rebours qui clignote. */}
      <div className="h-0.5 bg-seyes-soft" aria-hidden>
        <div className={clsx("h-full transition-[width] duration-1000", urgent ? "bg-margin" : "bg-ink/50")} style={{ width: `${elapsed}%` }} />
      </div>
    </header>
  );
}

/** Copie remise : confirmation claire, sans rien révéler avant la publication des résultats. */
function Submitted({ view, timeout }: { view: AttemptView; timeout: boolean }) {
  const message =
    timeout || view.submit_reason === "timeout"
      ? "Le temps est écoulé : votre copie a été remise automatiquement."
      : view.submit_reason === "exit_code"
        ? "Vous avez quitté l'examen avec l'autorisation de votre enseignant : votre copie est remise et ne peut plus être reprise."
        : view.submit_reason === "exit_limit"
          ? "Vous êtes sorti(e) de l'examen plus de fois que le règlement ne le permet : votre copie a été remise d'office, avec les réponses enregistrées."
          : "Votre copie a été remise.";
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-valid-soft text-valid">
        <CheckCircle2 className="size-7" aria-hidden />
      </span>
      <h1>{view.title}</h1>
      <div role="status" className="text-ink-deep">
        <p>{message}</p>
        <p className="mt-1 text-graphite">
          {view.answered}/{view.total} réponses enregistrées. Vous serez notifié(e) quand les résultats seront publiés.
        </p>
      </div>
      <ButtonLink href="/student">Retour à mes examens</ButtonLink>
    </div>
  );
}

/** Sortie contrôlée : le code est vérifié par le serveur, qui clôt la copie. Rien n'est jugé ici. */
function ExitDialog({ attemptId, beforeExit, onCancel, onExited }: { attemptId: string; beforeExit: () => Promise<void>; onCancel: () => void; onExited: () => Promise<void> }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const dialog = useCallback((el: HTMLDialogElement | null) => {
    if (el && !el.open) el.showModal();
  }, []);

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setPending(true);
    setError(null);
    try {
      await beforeExit(); // les réponses en cours d'enregistrement partent avant la clôture
      await api(`/student/attempts/${attemptId}/exit`, { method: "POST", body: { code } });
      await onExited();
    } catch (err) {
      if (err instanceof ApiError) {
        const left = err.problem.remaining_tries;
        setError(typeof left === "number" && left > 0 ? `${err.message} Il reste ${left} essai${left > 1 ? "s" : ""} avec ce code.` : err.message);
        if (err.code === "attempt_closed") await onExited();
      } else setError("Vérification impossible. Vérifiez votre connexion et réessayez.");
      setPending(false);
    }
  }

  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="exit-title" className="m-auto w-full max-w-md rounded-sheet border border-seyes bg-white p-6 backdrop:bg-ink-deep/40">
      <form onSubmit={confirm} className="flex flex-col gap-4">
        <h2 id="exit-title" className="text-xl">Quitter l&apos;examen</h2>
        <p className="text-sm text-ink-deep">
          Quitter l&apos;examen <strong>clôt définitivement votre copie</strong> : vos réponses enregistrées sont remises telles quelles, et vous ne
          pourrez pas la reprendre. Une nouvelle tentative n&apos;est possible que si le règlement de l&apos;examen ou votre enseignant
          l&apos;autorise.
        </p>
        <p className="text-sm text-graphite">Demandez le code de sortie à votre enseignant ou au surveillant. Il est valable quelques minutes et une seule fois.</p>
        <Field label="Code de sortie" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={32} placeholder="ABCD-EFGH" />
        {error && <Notice tone="error">{error}</Notice>}
        <div className="flex flex-wrap justify-end gap-3">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={pending}>Continuer l&apos;examen</Button>
          <Button type="submit" variant="danger" pending={pending}>Quitter définitivement</Button>
        </div>
      </form>
    </dialog>
  );
}

const SENSOR_TEXT: Record<SensorState, string> = {
  off: "éteint",
  starting: "démarrage…",
  active: "actif",
  denied: "accès refusé",
  unavailable: "indisponible",
};

/** Ce que l'étudiant voit de sa propre surveillance : rien n'est caché. */
function WatchPanel({ status, session, camera, microphone }: { status: ProctoringStatus; session: ProctoringSession | null; camera: boolean; microphone: boolean }) {
  const preview = useCallback(
    (el: HTMLDivElement | null) => {
      if (el) session?.attachPreview(el);
    },
    [session],
  );
  const problem = (camera && (status.camera === "denied" || status.camera === "unavailable")) || (microphone && (status.microphone === "denied" || status.microphone === "unavailable"));
  return (
    <section aria-label="Surveillance de l'examen" className="flex flex-wrap items-center gap-4 rounded-sheet border border-seyes bg-white px-4 py-3 text-sm">
      {camera && <div ref={preview} className="h-16 w-20 shrink-0 overflow-hidden rounded-control bg-paper-deep" />}
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="flex items-center gap-2 font-semibold text-ink-deep">
          <ShieldCheck className="size-4 text-ink" aria-hidden /> Examen surveillé
        </p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-graphite">
          {camera && <span className="inline-flex items-center gap-1"><Camera className="size-3.5" aria-hidden /> Caméra : {SENSOR_TEXT[status.camera]}</span>}
          {microphone && <span className="inline-flex items-center gap-1"><Mic className="size-3.5" aria-hidden /> Micro : {SENSOR_TEXT[status.microphone]}</span>}
          <span>Images et sons sont analysés sur votre appareil ; seuls des signaux horodatés sont transmis.</span>
          {status.queued > 0 && <span>{status.queued} signal(aux) en attente d&apos;envoi</span>}
        </p>
        {problem && (
          <p className="text-margin">
            Un appareil demandé par l&apos;examen n&apos;est pas accessible. Votre enseignant en est informé ; vous pouvez continuer à composer. Pour
            le réactiver, autorisez-le dans les réglages du navigateur puis rechargez la page.
          </p>
        )}
      </div>
    </section>
  );
}

function AnswerInput({ item, response, disabled, onChange }: { item: ItemView; response: Response; disabled: boolean; onChange: (r: Response) => void }) {
  if (item.options.length) {
    const multi = item.type === "multiple_choice";
    const chosen = new Set(response.option_ids ?? []);
    return (
      <fieldset disabled={disabled}>
        <legend className="mb-2 text-sm text-graphite">{multi ? "Plusieurs réponses possibles" : "Une seule réponse"}</legend>
        <div className="flex flex-col gap-2">
          {item.options.map((o) => (
            <label key={o.id} className={clsx("flex cursor-pointer items-center gap-3 rounded-control border bg-white px-4 py-3", chosen.has(o.id) ? "border-ink" : "border-seyes hover:border-graphite-soft")}>
              <input
                type={multi ? "checkbox" : "radio"}
                name={item.question_id}
                checked={chosen.has(o.id)}
                onChange={(e) => {
                  if (!multi) return onChange({ option_ids: [o.id] });
                  const next = new Set(chosen);
                  if (e.target.checked) next.add(o.id);
                  else next.delete(o.id);
                  onChange({ option_ids: item.options.map((x) => x.id).filter((x) => next.has(x)) });
                }}
                className="size-4 accent-ink"
              />
              {o.text}
            </label>
          ))}
        </div>
        {!multi && chosen.size > 0 && (
          <button type="button" onClick={() => onChange({ option_ids: [] })} className="mt-2 text-sm text-ink hover:underline">Effacer ma réponse</button>
        )}
      </fieldset>
    );
  }
  if (item.type === "numeric") {
    return (
      <label className="flex max-w-xs flex-col gap-1.5 text-sm font-semibold text-ink-deep">
        Votre réponse
        <input inputMode="decimal" value={response.value ?? ""} disabled={disabled} maxLength={60} onChange={(e) => onChange({ value: e.target.value })}
          className="figure min-h-11 rounded-control border border-seyes bg-white px-3 text-base font-normal focus:border-ink" />
      </label>
    );
  }
  const essay = item.type === "essay";
  const limit = essay ? 50000 : 500;
  return (
    <label className="flex flex-col gap-1.5 text-sm font-semibold text-ink-deep">
      Votre réponse
      <textarea value={response.text ?? ""} disabled={disabled} maxLength={limit} rows={essay ? 12 : 2} onChange={(e) => onChange({ text: e.target.value })}
        className="rounded-control border border-seyes bg-white px-3 py-2 text-base font-normal leading-relaxed focus:border-ink" />
      {essay && <span className="text-right font-normal text-graphite">{(response.text ?? "").length.toLocaleString("fr-FR")} caractères</span>}
    </label>
  );
}

export default function TakeExamPage() {
  return (
    <AppShell area="student">
      <WithRouteId render={(id) => <TakeExam id={id} />} />
    </AppShell>
  );
}
