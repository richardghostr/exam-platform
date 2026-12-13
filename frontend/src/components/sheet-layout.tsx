import { Brand } from "./app-shell";

/**
 * Mise en page des écrans publics (connexion, mot de passe) : une feuille Seyès avec sa marge rouge.
 * Le formulaire s'écrit « dans la copie », à droite de la marge.
 */
export function SheetLayout({ title, intro, children }: { title: string; intro?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="paper-seyes min-h-dvh">
      <div className="mx-auto grid min-h-dvh max-w-5xl grid-cols-1 md:grid-cols-[minmax(0,14rem)_1fr]">
        <div className="margin-rule hidden md:block" aria-hidden />
        <div className="flex flex-col px-6 py-10 sm:px-12">
          <Brand />
          <div className="my-auto w-full max-w-md py-12">
            <div className="rounded-sheet border border-seyes bg-white/95 p-7 shadow-[0_1px_0_var(--color-seyes)] sm:p-9">
              <h1>{title}</h1>
              {intro && <div className="mt-2 text-graphite">{intro}</div>}
              <div className="mt-7">{children}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
