"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { Role } from "./session";

export type OrgStats = {
  members: Record<Role, number>;
  active_members_30d: number;
  new_members_30d: number;
  /** 30 derniers jours (UTC), jours sans activité compris. */
  activity: { day: string; started: number; submitted: number }[];
  open_incidents: number;
};

export type Member = {
  membership_id: string;
  user_id: string;
  email: string;
  first_name: string;
  last_name: string;
  role: Role;
  status: "active" | "disabled";
  student_number: string | null;
  last_login_at: string | null;
  invitation_pending: boolean;
  created_at: string;
};

export type Page<T> = { items: T[]; total: number; page: number; page_size: number };

export type MemberFilters = { role?: Role | ""; status?: "active" | "disabled" | ""; q?: string; page: number };

export function useOrgStats() {
  return useQuery({ queryKey: ["org", "stats"], queryFn: () => api<OrgStats>("/org/stats") });
}

export function useMembers(filters: MemberFilters) {
  return useQuery({
    queryKey: ["org", "members", filters],
    queryFn: () => api<Page<Member>>("/org/members", { query: { ...filters, page_size: 25 } }),
    placeholderData: (prev) => prev,
  });
}

export type NewMember = { email: string; first_name: string; last_name: string; role: Role; student_number?: string | null };

export function useAddMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: NewMember) => api<Member>("/org/members", { method: "POST", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["org"] }),
  });
}

export function useUpdateMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; role?: Role; status?: "active" | "disabled" }) =>
      api<Member>(`/org/members/${id}`, { method: "PATCH", body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["org"] }),
  });
}

const dateFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });
export const formatDateTime = (iso: string | null) => (iso ? dateFormat.format(new Date(iso)) : "—");
