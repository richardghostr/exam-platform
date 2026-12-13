import clsx from "clsx";
import { Check, X } from "lucide-react";
import type { Option, QuestionType, Response } from "@/lib/exams";

/** Affiche une réponse d'étudiant ; si `correctIds` est fourni, marque les bonnes propositions. */
export function AnswerView({ type, options, response, correctIds }: { type: QuestionType; options: Option[]; response: Response | null; correctIds?: string[] | null }) {
  const r = response ?? {};
  if (type === "single_choice" || type === "multiple_choice" || type === "true_false") {
    const chosen = new Set(r.option_ids ?? []);
    return (
      <ul className="flex flex-col gap-1">
        {options.map((o) => {
          const picked = chosen.has(o.id);
          const correct = correctIds?.includes(o.id);
          return (
            <li
              key={o.id}
              className={clsx(
                "flex items-center gap-2 rounded-control border px-3 py-1.5",
                picked ? "border-ink bg-seyes-soft" : "border-seyes-soft",
              )}
            >
              <span className="w-4 shrink-0" aria-hidden>
                {correctIds && correct && <Check className="size-4 text-valid" />}
                {correctIds && picked && !correct && <X className="size-4 text-margin" />}
              </span>
              <span className={picked ? "font-semibold" : undefined}>{o.text}</span>
              {picked && <span className="sr-only">(choisie)</span>}
              {correctIds && correct && <span className="sr-only">(bonne réponse)</span>}
            </li>
          );
        })}
        {chosen.size === 0 && <li className="text-graphite italic">Pas de réponse.</li>}
      </ul>
    );
  }
  const text = type === "numeric" ? r.value : r.text;
  if (!text?.trim()) return <p className="text-graphite italic">Pas de réponse.</p>;
  return <p className="whitespace-pre-wrap rounded-control border border-seyes-soft bg-white px-3 py-2">{text}</p>;
}
