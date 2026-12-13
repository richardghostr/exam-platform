"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { QuestionType } from "./exams";

export type ExamAnalytics = {
  exam_id: string;
  title: string;
  summary: {
    assigned: number;
    submitted: number;
    graded: number;
    pending: number;
    max_points: number;
    passing_score_pct: number;
    mean: number | null;
    median: number | null;
    stdev: number | null;
    min: number | null;
    max: number | null;
    pass_rate: number | null;
    distribution: { bins: number[] };
  };
  questions: {
    question_id: string;
    number: number;
    type: QuestionType;
    stem: string;
    points: number;
    answered: number;
    blank: number;
    success: number | null;
    discrimination: number | null;
    options: { id: string; text: string; correct: boolean; chosen: number }[];
  }[];
  ai: { pairs: number; mean_abs_gap: number | null; mean_gap: number | null; within_10pct: number | null };
};

export const useExamAnalytics = (examId: string) =>
  useQuery({ queryKey: ["exams", examId, "analytics"], queryFn: () => api<ExamAnalytics>(`/exams/${examId}/analytics`) });

export const gradebookUrl = (examId: string, format: "csv" | "xlsx") => `/api/v1/exams/${examId}/gradebook?format=${format}`;
