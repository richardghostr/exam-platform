"use client";

import clsx from "clsx";
import { BookOpenCheck, Building2, ClipboardList, GraduationCap, KeyRound, LayoutGrid, Library, LogOut, Menu, School, Settings, Users, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState } from "react";
import { ApiError } from "@/lib/api";
import { homeFor, ROLE_LABEL, useLogout, useMe, useSwitchOrganization, type Me, type Role } from "@/lib/session";
import { Loading } from "./ui";

export type Area = "admin" | "teacher" | "student" | "platform" | "account";

type NavItem = { href: string; label: string; icon: React.ComponentType<{ className?: string }> };

// Uniquement des pages qui existent et fonctionnent : pas d'entrée de menu décorative.
const NAV: Record<Exclude<Area, "account">, NavItem[]> = {
  admin: [
    { href: "/admin", label: "Vue d'ensemble", icon: LayoutGrid },
    { href: "/admin/members", label: "Membres", icon: Users },
    { href: "/admin/classes", label: "Classes et matières", icon: School },
    { href: "/admin/exams", label: "Examens", icon: ClipboardList },
    { href: "/admin/settings", label: "Réglages", icon: Settings },
  ],
  teacher: [
    { href: "/teacher", label: "Mes examens", icon: LayoutGrid },
    { href: "/teacher/questions", label: "Banque de questions", icon: Library },
  ],
  student: [{ href: "/student", label: "Mes examens", icon: BookOpenCheck }],
  platform: [{ href: "/platform", label: "Établissements", icon: Building2 }],
};

const AREA_ROLE: Partial<Record<Area, Role>> = { admin: "org_admin", teacher: "teacher", student: "student" };

function allowed(me: Me, area: Area): boolean {
  if (area === "account") return true;
  if (area === "platform") return me.user.is_platform_admin;
  return me.active_organization?.role === AREA_ROLE[area];
}

// Mode concentration : pendant une épreuve en mode sécurisé, la page n'offre aucun lien pour en sortir.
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
        <div>
          <h1>Service momentanément indisponible</h1>
          <p className="mt-2 text-graphite">{me.error.message}</p>
        </div>
      </div>
    );
  }
  return <Shell me={me.data} area={area}>{children}</Shell>;
}

function Shell({ me, area, children }: { me: Me; area: Area; children: React.ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const logout = useLogout();
  const switchOrg = useSwitchOrganization();
  const navArea: Exclude<Area, "account"> =
    area === "account" ? (me.active_organization ? (Object.entries(AREA_ROLE).find(([, r]) => r === me.active_organization!.role)![0] as Exclude<Area, "account">) : "platform") : area;
  const items = NAV[navArea];
  const [focus, setFocus] = useState(false);

  return (
    <FocusContext.Provider value={setFocus}>
    <div className={clsx("min-h-dvh", !focus && "lg:grid lg:grid-cols-[17rem_1fr]")}>
      <div className={clsx("flex items-center justify-between border-b border-seyes px-4 py-3", !focus && "lg:hidden")}>
        <Brand />
        <button type="button" hidden={focus} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="app-nav" className="rounded p-2 text-ink">
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
          <span className="sr-only">{open ? "Fermer le menu" : "Ouvrir le menu"}</span>
        </button>
      </div>

      <aside
        id="app-nav"
        className={clsx(
          "margin-rule flex-col bg-paper-deep lg:sticky lg:top-0 lg:h-dvh",
          focus ? "hidden" : open ? "flex lg:flex" : "hidden lg:flex",
        )}
      >
        <div className="hidden px-6 pt-6 pb-4 lg:block">
          <Brand />
        </div>

        <div className="px-6 py-3">
          {me.organizations.length > 1 ? (
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-graphite">Établissement</span>
              <select
                value={me.active_organization?.id ?? ""}
                onChange={(e) => switchOrg.mutate(e.target.value)}
                className="min-h-10 rounded-control border border-seyes bg-white px-2 text-ink-deep"
              >
                {me.organizations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} — {ROLE_LABEL[o.role]}
                  </option>
                ))}
              </select>
            </label>
          ) : me.active_organization ? (
            <p className="text-sm">
              <span className="block font-semibold text-ink-deep">{me.active_organization.name}</span>
              <span className="text-graphite">{ROLE_LABEL[me.active_organization.role]}</span>
            </p>
          ) : null}
        </div>

        <nav aria-label="Navigation principale" className="flex-1 px-3 py-2">
          <ul className="flex flex-col gap-0.5">
            {items.map(({ href, label, icon: Icon }) => {
              // La rubrique reste active sur ses sous-pages (ex. /teacher/exams/… → « Mes examens »).
              const active = pathname === href || (href.split("/").length > 2 && pathname.startsWith(`${href}/`)) || (items[0].href === href && !items.some((i) => i.href !== href && pathname.startsWith(i.href)) && pathname.startsWith(`${href}/`));
              return (
                <li key={href}>
                  <Link
                    href={href}
                    onClick={() => setOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={clsx(
                      "flex min-h-10 items-center gap-3 rounded-control px-3 text-[0.9375rem]",
                      active ? "bg-white font-semibold text-ink shadow-[inset_3px_0_0_var(--color-ink)]" : "text-ink-deep hover:bg-white/70",
                    )}
                  >
                    <Icon className="size-4.5 shrink-0" />
                    {label}
                  </Link>
                </li>
              );
            })}
            {me.user.is_platform_admin && navArea !== "platform" && (
              <li>
                <Link href="/platform" className="flex min-h-10 items-center gap-3 rounded-control px-3 text-[0.9375rem] text-ink-deep hover:bg-white/70">
                  <Building2 className="size-4.5" /> Plateforme
                </Link>
              </li>
            )}
          </ul>
        </nav>

        <div className="border-t border-seyes px-6 py-4 text-sm">
          <p className="font-semibold text-ink-deep">{me.user.full_name}</p>
          <p className="truncate text-graphite">{me.user.email}</p>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            <Link href="/account" className="inline-flex items-center gap-1.5 text-ink hover:underline">
              <KeyRound className="size-4" /> Mon compte
            </Link>
            <button type="button" onClick={() => logout.mutate()} className="inline-flex items-center gap-1.5 text-ink hover:underline">
              <LogOut className="size-4" /> Se déconnecter
            </button>
          </div>
        </div>
      </aside>

      <main id="contenu" className="mx-auto w-full max-w-6xl px-5 py-8 sm:px-10 lg:py-12">
        {children}
      </main>
    </div>
    </FocusContext.Provider>
  );
}

export function Brand() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 text-ink-deep">
      <GraduationCap className="size-6 text-ink" aria-hidden />
      <span className="font-serif text-xl font-semibold tracking-tight">ExamSafe</span>
    </Link>
  );
}
