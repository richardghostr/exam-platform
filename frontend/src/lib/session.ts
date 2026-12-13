"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { api, ApiError } from "./api";

export type Role = "org_admin" | "teacher" | "student";

export type OrganizationRef = { id: string; name: string; slug: string; role: Role };

export type Me = {
  user: {
    id: string;
    email: string;
    first_name: string;
    last_name: string;
    full_name: string;
    locale: string;
    is_platform_admin: boolean;
  };
  organizations: OrganizationRef[];
  active_organization: OrganizationRef | null;
  csrf_token: string;
};

export const ROLE_LABEL: Record<Role, string> = {
  org_admin: "Administrateur",
  teacher: "Enseignant",
  student: "Étudiant",
};

export const ROLE_HOME: Record<Role, string> = {
  org_admin: "/admin",
  teacher: "/teacher",
  student: "/student",
};

/** Page d'accueil selon le rôle actif. Le serveur reste seul juge des droits. */
export function homeFor(me: Me): string {
  if (me.active_organization) return ROLE_HOME[me.active_organization.role];
  if (me.user.is_platform_admin) return "/platform";
  return "/no-organization";
}

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: () => api<Me>("/auth/me"),
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 2,
  });
}

export function useLogout() {
  const qc = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => api("/auth/logout", { method: "POST" }),
    onSettled: () => {
      qc.clear();
      router.replace("/login");
    },
  });
}

export function useSwitchOrganization() {
  const qc = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: (organization_id: string) =>
      api<Me>("/auth/switch-organization", { method: "POST", body: { organization_id } }),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(["me"], me);
      router.replace(homeFor(me));
    },
  });
}
