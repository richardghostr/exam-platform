import clsx from "clsx";
import { Check } from "lucide-react";
import type { QuestionType } from "@/lib/exams";

type PreviewOption = { text: string; is_correct: boolean };

/**
 * Aperçu d'une question telle que l'étudiant la verra pendant l'examen : énoncé, puis le champ de réponse
 * propre au type, inactif. `showKey` ajoute pour l'enseignant le repère des bonnes réponses, que l'étudiant ne voit jamais.
 */
export function QuestionPreview({
  type,
  stem,
  options,
  points,
  showKey = false,
  correctTrue,
}: {
  type: QuestionType;
  stem: string;
  options: PreviewOption[];
  points: number;
  showKey?: boolean;
  correctTrue?: boolean;
}) {
  const choices: PreviewOption[] =
    type === "true_false" ? [{ text: "Vrai", is_correct: correctTrue === true }, { text: "Faux", is_correct: correctTrue === false }] : options;
  const isChoice = type === "single_choice" || type === "multiple_choice" || type === "true_false";

  return (
    <div className="relative rounded-sheet border border-seyes bg-white py-4 pr-4 pl-10">
      <span aria-hidden className="absolute inset-y-0 left-7 w-px bg-margin/60" />
      <p className="mb-1 text-sm text-graphite">{points} point{points >= 2 ? "s" : ""}{type === "multiple_choice" && " · plusieurs réponses possibles"}</p>
      <p className={clsx("whitespace-pre-line text-ink-deep", !stem.trim() && "text-graphite italic")}>{stem.trim() || "L'énoncé apparaîtra ici."}</p>
      <div className="mt-4" aria-hidden>
        {isChoice ? (
          <ul className="flex flex-col gap-2">
            {choices.map((o, i) => (
              <li key={i} className="flex items-center gap-3 rounded-control border border-seyes px-3 py-2">
                <span className={clsx("size-4 shrink-0 border border-graphite-soft", type === "multiple_choice" ? "rounded-[3px]" : "rounded-full")} />
                <span className={clsx("flex-1", !o.text.trim() && "text-graphite italic")}>{o.text.trim() || `Proposition ${i + 1}`}</span>
                {showKey && o.is_correct && (
                  <span className="inline-flex items-center gap-1 text-sm font-semibold text-valid">
                    <Check className="size-4" /> Bonne réponse
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : type === "essay" ? (
          <div className="paper-lines h-28 rounded-control border border-seyes" />
        ) : (
          <div className="h-10 max-w-xs rounded-control border border-seyes" />
        )}
      </div>
    </div>
  );
}
