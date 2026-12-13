"use client";

/** IA (optionnelle) : réglages de l'établissement, consommation, génération de questions. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { QuestionType } from "./exams";

export type OrgSettings = { ai_enabled: boolean; ai_provider: string | null; proctoring_retention_days: number };
export type AIUsage = { since: string; calls: number; failed: number; input_tokens: number; output_tokens: number; by_kind: Record<string, number> };

export const useOrgSettings = () => useQuery({ queryKey: ["org-settings"], queryFn: () => api<OrgSettings>("/org/settings") });
export const useAIUsage = (enabled = true) => useQuery({ queryKey: ["ai-usage"], queryFn: () => api<AIUsage>("/org/ai-usage"), enabled });

/** L'IA est utilisable : un fournisseur est configuré sur le serveur et l'établissement l'a activée. */
export function useAIReady(): boolean {
  const s = useOrgSettings().data;
  return Boolean(s?.ai_enabled && s.ai_provider);
}

export function useSaveOrgSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { ai_enabled: boolean; proctoring_retention_days: number }) => api<OrgSettings>("/org/settings", { method: "PUT", body }),
    onSuccess: (data) => qc.setQueryData(["org-settings"], data),
  });
}

export type GenerateInput = { topic: string; level: string | null; types: QuestionType[]; count: number; points: number; source_text: string | null; subject_id: string | null };
export type GenerateResult = { created: string[]; rejected: string[] };

export function useGenerateQuestions() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: GenerateInput) => api<GenerateResult>("/questions/ai-generate", { method: "POST", body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["questions"] });
      qc.invalidateQueries({ queryKey: ["ai-usage"] });
    },
  });
}

export type SuggestionDetails = {
  justification: string;
  criteria: { critere: string; atteint: "oui" | "en_partie" | "non"; preuve: string }[];
  confidence: "faible" | "moyenne" | "elevee";
  suspicious_instructions: boolean;
  provider: string;
  model: string;
};

export const CONFIDENCE_LABEL = { faible: "faible", moyenne: "moyenne", elevee: "élevée" } as const;
export const MET_LABEL = { oui: "atteint", en_partie: "en partie", non: "non atteint" } as const;
