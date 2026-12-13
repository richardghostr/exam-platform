"use client";

import { useState } from "react";
import { AppShell } from "@/components/app-shell";
import { Check } from "lucide-react";
import { Button, Checkbox, Field, FigureRow, Notice, PageHeader, Skeleton } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { useAIUsage, useOrgSettings, useSaveOrgSettings, type OrgSettings } from "@/lib/ai";
import { formatDateTime } from "@/lib/org";

const KIND_LABEL: Record<string, string> = { grading_suggestion: "suggestions de note", question_generation: "générations de questions" };
const fmt = new Intl.NumberFormat("fr-FR");

/** Une rubrique de réglages : ce qu'elle règle à gauche, les commandes à droite. */
function Rubric({ id, title, description, children }: { id: string; title: string; description: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-4 border-b border-seyes-soft py-8 first:pt-0 md:grid-cols-[16rem_1fr] md:gap-10">
      <div>
        <h2 id={id} className="text-lg">{title}</h2>
        <p className="mt-1 text-sm text-graphite">{description}</p>
      </div>
      <div className="min-w-0 max-w-2xl">{children}</div>
    </section>
  );
}

function SettingsForm({ initial }: { initial: OrgSettings }) {
  const save = useSaveOrgSettings();
  const [ai, setAi] = useState(initial.ai_enabled);
  const [days, setDays] = useState(String(initial.proctoring_retention_days));
  const [done, setDone] = useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setDone(false);
    save.mutate({ ai_enabled: ai, proctoring_retention_days: Number(days) }, { onSuccess: () => setDone(true) });
  }
  const err = save.error;
  return (
    <form onSubmit={submit}>
      <Rubric id="ia" title="Assistance IA" description="Suggestions de note et brouillons de questions. L'enseignant valide toujours.">
        {initial.ai_provider ? (
          <Checkbox
            label="Autoriser les enseignants à utiliser l'IA"
            hint={`Fournisseur configuré sur le serveur : ${initial.ai_provider}. L'IA propose des notes pour les réponses rédigées et des brouillons de questions ; l'enseignant valide toujours. Les réponses des étudiants concernées sont envoyées au fournisseur.`}
            checked={ai}
            onChange={(e) => { setAi(e.target.checked); setDone(false); }}
          />
        ) : (
          <Notice>
            Aucun fournisseur d&apos;IA n&apos;est configuré sur ce serveur : les fonctions IA restent masquées. L&apos;hébergeur peut en
            configurer un (Claude ou un modèle local via Ollama) ; voir la documentation d&apos;installation.
          </Notice>
        )}
      </Rubric>
      <Rubric id="surv" title="Surveillance" description="Durée de conservation des signaux et incidents recueillis pendant les examens.">
        <Field
          label="Conservation des signaux de surveillance (jours)"
          hint="Entre 7 et 365 jours. Au-delà, les signaux et incidents sont supprimés chaque nuit ; les décisions déjà prises restent dans le journal d'audit."
          type="number"
          min={7}
          max={365}
          value={days}
          onChange={(e) => { setDays(e.target.value); setDone(false); }}
          required
          className="max-w-xs"
        />
      </Rubric>
      <div className="flex flex-col gap-3 py-6 md:pl-[18.5rem]">
        {err && <Notice tone="error">{err instanceof ApiError ? (Object.values(err.fieldErrors())[0] ?? err.message) : "Enregistrement impossible."}</Notice>}
        <div className="flex flex-wrap items-center gap-4">
          <Button type="submit" pending={save.isPending}>Enregistrer les réglages</Button>
          {done && <p role="status" className="inline-flex items-center gap-1.5 text-sm font-semibold text-valid"><Check className="size-4" aria-hidden /> Réglages enregistrés.</p>}
        </div>
      </div>
    </form>
  );
}

function Usage() {
  const usage = useAIUsage();
  if (usage.isPending) return <Skeleton lines={3} />;
  if (usage.isError) return <Notice tone="error">{usage.error.message}</Notice>;
  const u = usage.data;
  return (
    <section aria-labelledby="conso" className="grid gap-4 border-t border-seyes py-8 md:grid-cols-[16rem_1fr] md:gap-10">
      <div>
        <h2 id="conso" className="text-lg">Consommation IA</h2>
        <p className="mt-1 text-sm text-graphite">Depuis le {formatDateTime(u.since)} (30 derniers jours).</p>
      </div>
      <div className="max-w-2xl">
      {u.calls === 0 ? (
        <p className="text-graphite">Aucun appel à l&apos;IA sur cette période.</p>
      ) : (
        <>
          <FigureRow value={u.calls} label="appels" />
          {Object.entries(u.by_kind).map(([k, n]) => <FigureRow key={k} value={n} label={KIND_LABEL[k] ?? k} />)}
          <FigureRow value={u.failed} label="appels en échec" tone={u.failed ? "attention" : undefined} />
          <FigureRow value={fmt.format(u.input_tokens)} label="jetons envoyés" />
          <FigureRow value={fmt.format(u.output_tokens)} label="jetons reçus" />
        </>
      )}
      </div>
    </section>
  );
}

function Settings() {
  const settings = useOrgSettings();
  if (settings.isPending) return <Skeleton lines={6} label="Chargement des réglages…" />;
  if (settings.isError) return <Notice tone="error">{settings.error.message}</Notice>;
  return (
    <>
      <SettingsForm initial={settings.data} />
      <Usage />
    </>
  );
}

export default function SettingsPage() {
  return (
    <AppShell area="admin">
      <PageHeader title="Réglages" description="Options de l'établissement : assistance IA et conservation des données de surveillance." />
      <Settings />
    </AppShell>
  );
}
