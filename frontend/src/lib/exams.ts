"use client";

/** Classes, banque de questions, examens, passage et correction : types alignés sur l'API et hooks. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import type { Page } from "./org";

// ---------------------------------------------------------------- classes et matières

export type Subject = { id: string; name: string; code: string | null };
export type SchoolClass = { id: string; name: string; academic_year: string; archived: boolean; student_count: number; teacher_names: string[] };
export type ClassMember = { user_id: string; first_name: string; last_name: string; email: string; role: "student" | "teacher"; student_number: string | null };

export const useSubjects = () => useQuery({ queryKey: ["subjects"], queryFn: () => api<Subject[]>("/subjects") });
export const useClasses = () => useQuery({ queryKey: ["classes"], queryFn: () => api<SchoolClass[]>("/classes") });
export const useClassMembers = (id: string | null) =>
  useQuery({ queryKey: ["classes", id, "members"], queryFn: () => api<ClassMember[]>(`/classes/${id}/members`), enabled: !!id });

export function useInvalidate() {
  const qc = useQueryClient();
  return (...keys: string[]) => Promise.all(keys.map((k) => qc.invalidateQueries({ queryKey: [k] })));
}

// ---------------------------------------------------------------- questions

export type QuestionType = "single_choice" | "multiple_choice" | "true_false" | "short_answer" | "numeric" | "essay";

export const TYPE_LABELS: Record<QuestionType, string> = {
  single_choice: "Choix unique",
  multiple_choice: "Choix multiple",
  true_false: "Vrai / faux",
  short_answer: "Réponse courte",
  numeric: "Réponse numérique",
  essay: "Rédaction",
};

export type QuestionSettings = {
  correct?: boolean;
  accepted_answers?: string[];
  case_sensitive?: boolean;
  value?: number;
  tolerance?: number;
  model_answer?: string;
};

export type Question = {
  id: string;
  type: QuestionType;
  type_label: string;
  stem: string;
  explanation: string | null;
  default_points: number;
  difficulty: number;
  tags: string[];
  subject_id: string | null;
  shared: boolean;
  status: "draft" | "ready" | "archived";
  origin: string;
  options: { id: string; text: string; is_correct: boolean }[];
  settings: QuestionSettings;
  owner_id: string;
  owner_name: string;
  editable: boolean;
  used_in_exams: number;
  updated_at: string;
};

export type QuestionInput = {
  type: QuestionType;
  stem: string;
  explanation?: string | null;
  default_points: number;
  difficulty: number;
  tags: string[];
  subject_id: string | null;
  shared: boolean;
  status: "draft" | "ready";
  options: { text: string; is_correct: boolean }[];
  settings: QuestionSettings;
};

export type QuestionFilters = { q?: string; type?: QuestionType | ""; scope?: "all" | "mine" | "shared"; page: number };

export const useQuestions = (f: QuestionFilters) =>
  useQuery({
    queryKey: ["questions", f],
    queryFn: () => api<Page<Question>>("/questions", { query: { ...f, page_size: 20 } }),
    placeholderData: (prev) => prev,
  });

// ---------------------------------------------------------------- examens (enseignant)

export type ResultsPolicy = { show_score: boolean; show_answers: boolean; show_correct_answers: boolean; show_feedback: boolean };
export type Phase = "draft" | "scheduled" | "open" | "closed" | "archived";

export type ExamSummary = {
  id: string;
  title: string;
  status: "draft" | "published" | "closed" | "archived";
  phase: Phase;
  opens_at: string;
  closes_at: string;
  duration_minutes: number;
  question_count: number;
  max_points: number;
  assigned_students: number;
  submitted: number;
  in_progress: number;
  pending_reviews: number;
  results_published: boolean;
  owner_name: string;
  open_incidents: number;
};

export type ExamItem = { question_id: string; type: QuestionType; type_label: string; stem: string; points: number; mcq_mode: "all_or_nothing" | "partial" };

export type ExamDetail = ExamSummary & {
  description: string | null;
  instructions: string | null;
  subject_id: string | null;
  max_attempts: number;
  passing_score_pct: number;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  results_policy: ResultsPolicy;
  proctoring_policy: ExamPolicy;
  sections: { title: string; items: ExamItem[] }[];
  class_ids: string[];
  user_ids: string[];
  editable_content: boolean;
  problems: string[];
};

export type ExamSettingsInput = {
  title: string;
  description: string | null;
  instructions: string | null;
  subject_id: string | null;
  opens_at: string;
  closes_at: string;
  duration_minutes: number;
  max_attempts: number;
  passing_score_pct: number;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  results_policy: ResultsPolicy;
  proctoring_policy: ExamPolicy;
};

export const PHASE_LABEL: Record<Phase, string> = {
  draft: "Brouillon",
  scheduled: "Programmé",
  open: "Ouvert",
  closed: "Fermé",
  archived: "Archivé",
};

export const useExams = (status?: string) =>
  useQuery({ queryKey: ["exams", status ?? ""], queryFn: () => api<ExamSummary[]>("/exams", { query: { status } }) });
export const useExam = (id: string) => useQuery({ queryKey: ["exams", id], queryFn: () => api<ExamDetail>(`/exams/${id}`) });

export function useExamAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body }: { path: string; method?: "POST" | "PUT" | "DELETE"; body?: unknown }) =>
      api<ExamDetail & { result?: string }>(`/exams/${id}${path}`, { method, body }),
    onSuccess: (data) => {
      if (data && "id" in data) qc.setQueryData(["exams", id], data);
      qc.invalidateQueries({ queryKey: ["exams"] });
      qc.invalidateQueries({ queryKey: ["attempts"] });
    },
  });
}

// ---------------------------------------------------------------- copies et correction (enseignant)

export type AttemptRow = {
  id: string;
  student_id: string;
  student_name: string;
  number: number;
  status: AttemptStatus;
  started_at: string;
  submitted_at: string | null;
  submit_reason: SubmitReason | null;
  score_points: number | null;
  max_points: number;
  pending_reviews: number;
  open_incidents: number;
  extra_attempts: number;
  exit_code_failures: number;
};

export type SubmitReason = keyof typeof SUBMIT_REASON_LABEL;

/** Surveillance (signaux, avec consentement) et mode examen sécurisé (restrictions de l'interface). */
export type ExamPolicy = {
  enabled?: boolean;
  camera?: boolean;
  microphone?: boolean;
  browser?: boolean;
  fullscreen_required?: boolean;
  block_context_menu?: boolean;
  block_clipboard?: boolean;
  exit_code_required?: boolean;
  max_exits?: number | null;
  exits_action?: "warn" | "submit";
};

export type AttemptStatus = "in_progress" | "submitted" | "graded" | "published" | "voided";

export const ATTEMPT_STATUS_LABEL: Record<AttemptStatus, string> = {
  in_progress: "En cours",
  submitted: "À corriger",
  graded: "Corrigée",
  published: "Résultat publié",
  voided: "Annulée",
};

export const SUBMIT_REASON_LABEL = {
  user: "remise par l'étudiant",
  timeout: "temps écoulé",
  closed: "examen fermé",
  exit_code: "sortie autorisée par code",
  exit_limit: "trop de sorties de l'examen",
} as const;

export type Option = { id: string; text: string };
export type Response = { option_ids?: string[]; value?: string; text?: string };

export type AnswerKey = {
  type: QuestionType;
  points: string;
  mcq_mode: string;
  correct_option_ids: string[];
  accepted_answers: string[];
  case_sensitive: boolean;
  value: number | null;
  tolerance: number;
  model_answer: string | null;
  explanation: string | null;
};

export type ReviewItem = {
  question_id: string;
  type: QuestionType;
  stem: string;
  points: number;
  options: Option[];
  response: Response;
  key: AnswerKey;
  awarded: number | null;
  needs_review: boolean;
  grade_source: "auto" | "manual" | "ai_suggestion" | null;
  feedback: string | null;
  history: { source: string; points: number | null; feedback: string | null; grader_name: string | null; created_at: string; details: Record<string, unknown> }[];
};

export type Review = {
  attempt: AttemptRow;
  exam_id: string;
  exam_title: string;
  teacher_comment: string | null;
  results_published: boolean;
  sections: { title: string; items: ReviewItem[] }[];
};

export const useExamAttempts = (examId: string, enabled = true) =>
  useQuery({ queryKey: ["attempts", "exam", examId], queryFn: () => api<AttemptRow[]>(`/exams/${examId}/attempts`), enabled });
export const useReview = (attemptId: string) =>
  useQuery({ queryKey: ["attempts", "review", attemptId], queryFn: () => api<Review>(`/attempts/${attemptId}/review`) });

// ---------------------------------------------------------------- étudiant

export type ProctoringInfo = {
  enabled: boolean;
  camera: boolean;
  microphone: boolean;
  browser: boolean;
  fullscreen_required: boolean;
  block_context_menu: boolean;
  block_clipboard: boolean;
  exit_code_required: boolean;
  max_exits: number | null;
  exits_action: "warn" | "submit";
};

export type StudentExam = {
  id: string;
  title: string;
  subject_name: string | null;
  teacher_name: string;
  phase: "scheduled" | "open" | "closed";
  opens_at: string;
  closes_at: string;
  duration_minutes: number;
  question_count: number;
  max_attempts: number;
  attempts_used: number;
  in_progress_attempt_id: string | null;
  can_start: boolean;
  proctoring: ProctoringInfo;
  results: { attempt_id: string; number: number; status: AttemptStatus; submitted_at: string | null; result_available: boolean }[];
};

export type ItemView = {
  question_id: string;
  type: QuestionType;
  stem: string;
  points: number;
  options: Option[];
  response: Response;
  flagged: boolean;
  client_revision: number;
};

export type AttemptView = {
  id: string;
  exam_id: string;
  title: string;
  instructions: string | null;
  status: AttemptStatus;
  submit_reason: SubmitReason | null;
  started_at: string;
  deadline_at: string;
  server_now: string;
  remaining_seconds: number;
  sections: { title: string; items: ItemView[] }[];
  answered: number;
  total: number;
  proctoring: ProctoringInfo;
  proctoring_consent_at: string | null;
};

export type ResultItem = {
  question_id: string;
  type: QuestionType;
  stem: string;
  points: number;
  options: Option[];
  response: Response | null;
  awarded: number | null;
  correct_option_ids: string[] | null;
  accepted_answers: string[] | null;
  expected_value: number | null;
  explanation: string | null;
  feedback: string | null;
};

export type Result = {
  attempt_id: string;
  exam_title: string;
  submitted_at: string | null;
  score_points: number | null;
  max_points: number;
  score_pct: number | null;
  passed: boolean | null;
  teacher_comment: string | null;
  sections: { title: string; items: ResultItem[] }[];
};

export const useStudentExams = () => useQuery({ queryKey: ["student", "exams"], queryFn: () => api<StudentExam[]>("/student/exams") });

export type Notification = { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
export const useNotifications = () => useQuery({ queryKey: ["notifications"], queryFn: () => api<Notification[]>("/notifications") });

// ---------------------------------------------------------------- formats

const fmt = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 2 });
export const points = (n: number | null | undefined) => (n === null || n === undefined ? "—" : fmt.format(n));

/** `datetime-local` ↔ ISO avec fuseau : l'API refuse les dates sans fuseau. */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export const fromLocalInput = (value: string) => new Date(value).toISOString();

// ---------------------------------------------------------------- surveillance

export type IncidentStatus = "open" | "under_review" | "dismissed" | "confirmed_minor" | "confirmed_major";
export type Severity = "info" | "low" | "medium" | "high";

export type Incident = {
  id: string;
  attempt_id: string;
  student_name: string;
  type: string;
  type_label: string;
  severity: Severity;
  confidence: number;
  first_at: string;
  last_at: string;
  total_seconds: number;
  event_count: number;
  status: IncidentStatus;
  summary: string | null;
  decisions: { decision: IncidentStatus; comment: string | null; decided_by_name: string; created_at: string }[];
};

export type IncidentDetail = Incident & {
  events: { type: string; started_at: string; ended_at: string; confidence: number; metrics: Record<string, unknown> }[];
};

export const INCIDENT_STATUS_LABEL: Record<IncidentStatus, string> = {
  open: "À examiner",
  under_review: "En cours d'examen",
  dismissed: "Écarté",
  confirmed_minor: "Confirmé (mineur)",
  confirmed_major: "Confirmé (grave)",
};

export const SEVERITY_LABEL: Record<Severity, string> = { info: "Information", low: "Faible", medium: "Moyenne", high: "Élevée" };

export const useExamIncidents = (examId: string, enabled = true) =>
  useQuery({ queryKey: ["incidents", "exam", examId], queryFn: () => api<Incident[]>(`/exams/${examId}/incidents`), enabled });
export const useIncident = (id: string | null) =>
  useQuery({ queryKey: ["incidents", "detail", id], queryFn: () => api<IncidentDetail>(`/incidents/${id}`), enabled: !!id });

export function useDecideIncident(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { decision: IncidentStatus; comment?: string }) =>
      api<IncidentDetail>(`/incidents/${id}/decisions`, { method: "POST", body }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["incidents"] });
      qc.invalidateQueries({ queryKey: ["attempts"] });
    },
  });
}
