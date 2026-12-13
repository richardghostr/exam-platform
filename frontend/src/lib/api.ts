/**
 * Client de l'API ExamSafe. Les appels passent par /api (réécrit vers FastAPI par Next) :
 * le cookie de session reste same-origin et HttpOnly ; aucun jeton n'est stocké en JavaScript.
 */

export type Problem = {
  title: string;
  status: number;
  detail: string;
  errors?: { loc: (string | number)[]; msg: string }[];
  problems?: string[];
  retry_after?: number;
  remaining_tries?: number;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly problem: Problem;

  constructor(problem: Problem) {
    super(problem.detail);
    this.status = problem.status;
    this.code = problem.title;
    this.problem = problem;
  }

  /** Messages d'erreur par champ, pour les erreurs de validation (422). */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const e of this.problem.errors ?? []) {
      const field = String(e.loc[e.loc.length - 1]);
      out[field] ??= translateValidation(e.msg);
    }
    return out;
  }
}

function translateValidation(msg: string): string {
  if (msg.includes("valid email")) return "Adresse e-mail invalide.";
  if (msg.includes("at least")) return "Valeur trop courte.";
  if (msg.includes("Input should be")) return "Valeur non autorisée.";
  if (msg.includes("Field required")) return "Champ obligatoire.";
  return msg.replace(/^Value error, /, "");
}

function csrfToken(): string {
  const match = document.cookie.match(/(?:^|;\s*)examsafe_csrf=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

type Options = { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown; query?: Record<string, string | number | undefined | null> };

export async function api<T = unknown>(path: string, { method = "GET", body, query }: Options = {}): Promise<T> {
  const url = new URL(`/api/v1${path}`, window.location.origin);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
  }
  const headers: Record<string, string> = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (method !== "GET") headers["X-CSRF-Token"] = csrfToken();

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers,
      credentials: "same-origin",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError({ title: "network_error", status: 0, detail: "Connexion au serveur impossible. Vérifiez votre réseau." });
  }

  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      data && typeof data === "object" && "detail" in data
        ? (data as Problem)
        : { title: "http_error", status: response.status, detail: "Le serveur a renvoyé une erreur inattendue." },
    );
  }
  return data as T;
}
