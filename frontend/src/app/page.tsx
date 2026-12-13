import { CheckCircle2, ClipboardCheck, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Brand } from "@/components/app-shell";

export default function HomePage() {
  return (
    <div className="paper-seyes min-h-dvh">
      <div className="mx-auto grid min-h-dvh max-w-6xl grid-cols-1 md:grid-cols-[minmax(0,12rem)_1fr]">
        <div className="margin-rule hidden md:block" aria-hidden />
        <div className="flex flex-col px-6 py-8 sm:px-12">
          <header className="flex items-center justify-between">
            <Brand />
            <Link href="/login" className="rounded-control bg-ink px-4 py-2 font-semibold text-white hover:bg-ink-hover">
              Se connecter
            </Link>
          </header>

          <main className="my-auto max-w-3xl py-16">
            <h1 className="text-4xl leading-tight sm:text-5xl">
              Des examens en ligne qu&apos;on corrige vite et qu&apos;on surveille avec discernement.
            </h1>
            <p className="mt-6 max-w-xl text-lg text-graphite">
              ExamSafe réunit la préparation des sujets, le passage chronométré, la surveillance et la correction.
              Les alertes de surveillance restent des signaux : c&apos;est toujours un enseignant qui décide.
            </p>

            <ul className="mt-12 grid gap-6 sm:grid-cols-3">
              {[
                { icon: ClipboardCheck, title: "Correction rapide", text: "Questions objectives corrigées à la soumission, copies ouvertes notées question par question." },
                { icon: ShieldCheck, title: "Surveillance mesurée", text: "Analyse locale dans le navigateur, aucune vidéo continue envoyée, conservation limitée." },
                { icon: CheckCircle2, title: "Résultats publiés", text: "Les étudiants voient leurs notes et commentaires quand l'enseignant les publie." },
              ].map(({ icon: Icon, title, text }) => (
                <li key={title} className="bg-paper/90 p-1">
                  <Icon className="size-6 text-ink" aria-hidden />
                  <h2 className="mt-3 text-lg">{title}</h2>
                  <p className="mt-1 text-[0.9375rem] text-graphite">{text}</p>
                </li>
              ))}
            </ul>
          </main>

          <footer className="text-sm text-graphite">ExamSafe — plateforme d&apos;évaluation en ligne</footer>
        </div>
      </div>
    </div>
  );
}
