"use client";

import clsx from "clsx";
import {
  BookOpenCheck,
  Building2,
  ClipboardList,
  KeyRound,
  LayoutDashboard,
  Library,
  LogOut,
  Menu as MenuIcon,
  Radar,
  School,
  Settings,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { homeFor, ROLE_LABEL, useLogout, useMe, useSwitchOrganization, type Me, type Role } from "@/lib/session";
import { Brand } from "./brand";
import { Loading } from "./ui";

export { Brand } from "./brand";

export type Area = "admin" | "teacher" | "student" | "platform" | "account";

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }>; exact?: boolean };

// Uniquement des pages qui existent et fonctionnent : pas d'entrée de menu décorative.
const NAV: Record<Exclude<Area, "account">, NavItem[]> = {
  admin: [
    { href: "/admin", label: "Vue d'ensemble", icon: LayoutDashboard, exact: true },
    { href: "/admin/members", label: "Membres", icon: Users },
    { href: "/admin/classes", label: "Classes et matières", icon: School },
    { href: "/admin/exams", label: "Examens", icon: ClipboardList },
    { href: "/admin/monitoring", label: "Surveillance", icon: Radar },
    { href: "/admin/settings", label: "Réglages", icon: Settings },
  ],
  teacher: [
    { href: "/teacher", label: "Tableau de bord", icon: LayoutDashboard, exact: true },
    { href: "/teacher/exams", label: "Mes examens", icon: ClipboardList },
    { href: "/teacher/questions", label: "Banque de questions", icon: Library },
    { href: "/teacher/monitoring", label: "Surveillance", icon: Radar },
  ],
  student: [{ href: "/student", label: "Mes examens", icon: BookOpenCheck }],
  platform: [{ href: "/platform", label: "Établissements", icon: Building2 }],
};

/** Rubrique active : correspondance exacte pour les accueils, préfixe pour les autres (sous-pages comprises). */
function isActive(item: NavItem, pathname: string) {
  return item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
}

const AREA_ROLE: Partial<Record<Area, Role>> = { admin: "org_admin", teacher: "teacher", student: "student" };

function allowed(me: Me, area: Area): boolean {
  if (area === "account") return true;
  if (area === "platform") return me.user.is_platform_admin;
  return me.active_organization?.role === AREA_ROLE[area];
}

// Mode concentration : pendant une épreuve, la page n'offre aucun lien pour en sortir.
const FocusContext = createContext<(on: boolean) => void>(() => undefined);

export function useFocusMode(on: boolean) {
  const setFocus = useContext(FocusContext);
  useEffect(() => {
    setFocus(on);
    return () => setFocus(false);
  }, [on, setFocus]);
}

export function AppShell({ area, children }: { area: Area; children: React.ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const unauthenticated = me.error instanceof ApiError && me.error.status === 401;
  const forbidden = me.data && !allowed(me.data, area);

  useEffect(() => {
    if (unauthenticated) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    else if (forbidden && me.data) router.replace(homeFor(me.data));
  }, [unauthenticated, forbidden, me.data, router]);

  if (me.isPending || unauthenticated || forbidden) {
    return (
      <div className="grid min-h-dvh place-items-center">
        <Loading label="Ouverture de votre espace…" />
      </div>
    );
  }
  if (me.isError) {
    return (
      <div className="grid min-h-dvh place-items-center p-6 text-center">
        <div className="max-w-md">
          <h1>Service momentanément indisponible</h1>
          <p className="mt-2 text-graphite">Le serveur ne répond pas. Vérifiez votre connexion, puis rechargez la page.</p>
          <p className="mt-1 text-sm text-graphite-soft">{me.error.message}</p>
        </div>
      </div>
    );
  }
  return <Shell me={me.data} area={area}>{children}</Shell>;
}

function navAreaFor(me: Me, area: Area): Exclude<Area, "account"> {
  if (area !== "account") return area;
  const role = me.active_organization?.role;
  return (Object.entries(AREA_ROLE).find(([, r]) => r === role)?.[0] as Exclude<Area, "account"> | undefined) ?? "platform";
}

function Shell({ me, area, children }: { me: Me; area: Area; children: React.ReactNode }) {
  const [focus, setFocus] = useState(false);
  const navArea = navAreaFor(me, area);
  // Un seul arbre, des cadres masqués : passer en mode concentration ne remonte pas la page (brouillons conservés).
  return (
    <FocusContext.Provider value={setFocus}>
      <a href="#contenu" className="sr-only z-50 rounded-control bg-white px-4 py-2 font-semibold text-ink shadow-float focus:not-sr-only focus:fixed focus:top-3 focus:left-3">
        Aller au contenu
      </a>
      {navArea === "student" ? (
        <StudentFrame me={me} focus={focus}>{children}</StudentFrame>
      ) : (
        <StaffFrame me={me} navArea={navArea} focus={focus}>{children}</StaffFrame>
      )}
    </FocusContext.Provider>
  );
}

function OrgSwitch({ me }: { me: Me }) {
  const switchOrg = useSwitchOrganization();
  if (me.organizations.length > 1) {
    return (
      <label className="flex flex-col gap-1 text-sm">
        <span>Établissement</span>
        <select
          value={me.active_organization?.id ?? ""}
          onChange={(e) => switchOrg.mutate(e.target.value)}
          className="min-h-10 rounded-control border border-night-line bg-night-raised px-2 text-white"
        >
          {me.organizations.map((o) => (
            <option key={o.id} value={o.id}>
              {o.name} — {ROLE_LABEL[o.role]}
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (!me.active_organization) return null;
  return (
    <p className="text-sm">
      <span className="block font-semibold text-white">{me.active_organization.name}</span>
      <span>{ROLE_LABEL[me.active_organization.role]}</span>
    </p>
  );
}

function initials(me: Me) {
  return `${me.user.first_name?.[0] ?? ""}${me.user.last_name?.[0] ?? ""}`.toUpperCase() || "?";
}

/** Administrateur, enseignant, plateforme : colonne de navigation à l'encre, contenu sur papier. */
function StaffFrame({ me, navArea, focus, children }: { me: Me; navArea: Exclude<Area, "account">; focus: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const logout = useLogout();
  const items = NAV[navArea];

  return (
    <div className={clsx("min-h-dvh", !focus && "lg:grid lg:grid-cols-[16.5rem_1fr]")}>
      <div className={clsx("on-night sticky top-0 z-30 items-center justify-between bg-night px-4 py-2.5 lg:hidden", focus ? "hidden" : "flex")}>
        <Brand tone="night" />
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="app-nav"
          className="inline-flex size-11 items-center justify-center rounded-control text-white hover:bg-night-raised"
        >
          {open ? <X className="size-5" aria-hidden /> : <MenuIcon className="size-5" aria-hidden />}
          <span className="sr-only">{open ? "Fermer le menu" : "Ouvrir le menu"}</span>
        </button>
      </div>

      <aside
        id="app-nav"
        className={clsx(
          "on-night flex-col bg-night text-night-text lg:sticky lg:top-0 lg:h-dvh",
          focus ? "hidden" : open ? "fixed inset-x-0 top-[4rem] bottom-0 z-20 flex animate-rise overflow-y-auto lg:static lg:animate-none" : "hidden lg:flex",
        )}
      >
        <div className="hidden px-5 pt-6 pb-5 lg:block">
          <Brand tone="night" />
        </div>

        <div className="mx-3 mt-3 rounded-sheet border border-night-line px-3 py-2.5 lg:mt-0">
          <OrgSwitch me={me} />
        </div>

        <nav aria-label="Navigation principale" className="flex-1 px-3 py-4">
          <ul className="flex flex-col gap-0.5">
            {items.map((item) => {
              const active = isActive(item, pathname);
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "relative flex min-h-10 items-center gap-3 rounded-control px-3 text-[0.9375rem] transition-colors",
                      active ? "bg-night-raised font-semibold text-white" : "hover:bg-night-raised/60 hover:text-white",
                    )}
                  >
                    {active && <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-margin" aria-hidden />}
                    <Icon className={clsx("size-[1.125rem] shrink-0", active && "text-white")} />
                    {item.label}
                  </Link>
                </li>
              );
            })}
            {me.user.is_platform_admin && navArea !== "platform" && (
              <li className="mt-3 border-t border-night-line pt-3">
                <Link href="/platform" className="flex min-h-10 items-center gap-3 rounded-control px-3 text-[0.9375rem] hover:bg-night-raised/60 hover:text-white">
                  <Building2 className="size-[1.125rem]" /> Plateforme
                </Link>
              </li>
            )}
          </ul>
        </nav>

        <div className="border-t border-night-line px-4 py-4 text-sm">
          <div className="flex items-center gap-3">
            <span className="figure inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-night-raised font-semibold text-white" aria-hidden>
              {initials(me)}
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold text-white">{me.user.full_name}</p>
              <p className="truncate">{me.user.email}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-1">
            <Link href="/account" onClick={() => setOpen(false)} className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-2 hover:bg-night-raised hover:text-white">
              <KeyRound className="size-4" aria-hidden /> Mon compte
            </Link>
            <button type="button" onClick={() => logout.mutate()} className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-2 hover:bg-night-raised hover:text-white">
              <LogOut className="size-4" aria-hidden /> Se déconnecter
            </button>
          </div>
        </div>
      </aside>

      <main id="contenu" className={clsx(!focus && "mx-auto w-full max-w-[76rem] px-4 py-6 sm:px-8 lg:px-10 lg:py-10")}>
        {children}
      </main>
    </div>
  );
}

/** Étudiant : barre supérieure claire, contenu centré. Une seule rubrique : pas de barre latérale. */
function StudentFrame({ me, focus, children }: { me: Me; focus: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const logout = useLogout();

  return (
    <div className="min-h-dvh">
      <header className={clsx("sticky top-0 z-30 border-b border-seyes bg-white/95 backdrop-blur-sm", focus && "hidden")}>
        <div className="relative mx-auto flex max-w-5xl items-center gap-6 px-4 py-2.5 sm:px-6">
          <Brand href="/student" />
          <nav aria-label="Navigation principale" className={clsx("sm:static sm:block sm:border-0 sm:p-0", open ? "absolute inset-x-0 top-full z-20 block border-b border-seyes bg-white px-4 py-3" : "hidden")}>
            <ul className="flex flex-col gap-1 sm:flex-row sm:items-center">
              {NAV.student.map((item) => {
                const active = isActive(item, pathname);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={clsx(
                        "inline-flex min-h-10 items-center gap-2 px-3 text-[0.9375rem]",
                        active ? "font-semibold text-ink-deep sm:shadow-[inset_0_-2px_0_var(--color-margin)]" : "text-graphite hover:text-ink-deep",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="mt-2 flex flex-col gap-1 border-t border-seyes-soft pt-2 sm:hidden">
              <p className="px-3 py-1 text-sm text-graphite">
                {me.user.full_name} · {me.active_organization?.name}
              </p>
              <Link href="/account" onClick={() => setOpen(false)} className="inline-flex min-h-10 items-center gap-2 px-3 text-ink-deep">
                <KeyRound className="size-4" aria-hidden /> Mon compte
              </Link>
              <button type="button" onClick={() => logout.mutate()} className="inline-flex min-h-10 items-center gap-2 px-3 text-ink-deep">
                <LogOut className="size-4" aria-hidden /> Se déconnecter
              </button>
            </div>
          </nav>
          <div className="ml-auto hidden items-center gap-1 text-sm sm:flex">
            <span className="mr-2 text-right leading-tight">
              <span className="block font-semibold text-ink-deep">{me.user.full_name}</span>
              <span className="block text-graphite">{me.active_organization?.name}</span>
            </span>
            <Link href="/account" className="inline-flex min-h-10 items-center gap-1.5 rounded-control px-2.5 text-ink hover:bg-seyes-soft">
              <KeyRound className="size-4" aria-hidden /> Mon compte
            </Link>
            <button type="button" onClick={() => logout.mutate()} className="inline-flex min-h-10 items-center gap-1.5 rounded-control px-2.5 text-ink hover:bg-seyes-soft">
              <LogOut className="size-4" aria-hidden /> Se déconnecter
            </button>
          </div>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="ml-auto inline-flex size-11 items-center justify-center rounded-control text-ink-deep sm:hidden"
          >
            {open ? <X className="size-5" aria-hidden /> : <MenuIcon className="size-5" aria-hidden />}
            <span className="sr-only">{open ? "Fermer le menu" : "Ouvrir le menu"}</span>
          </button>
        </div>
      </header>
      <main id="contenu" className={clsx(!focus && "mx-auto w-full max-w-5xl px-4 py-6 sm:px-6 lg:py-10")}>{children}</main>
    </div>
  );
}
