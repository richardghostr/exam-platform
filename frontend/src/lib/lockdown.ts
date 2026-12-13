"use client";

/**
 * Mode examen sécurisé, côté page : restrictions ciblées de l'interface pendant une copie en cours.
 *
 * Ce que cela fait : bloquer, dans la page, le menu contextuel, le presse-papiers (copier, couper,
 * coller, tout sélectionner hors des champs, imprimer, enregistrer), la sélection et le glisser-déposer.
 * Ce que cela ne peut pas faire : empêcher Alt+Tab, la touche Windows, Ctrl+Alt+Suppr, une capture
 * d'écran système, un second appareil. Rien ici n'est une garantie : c'est un frein, et les sorties
 * sont détectées et comptées par le serveur (voir `ProctoringSession`).
 *
 * La saisie n'est jamais gênée : lettres, effacement, flèches, Tab, Entrée, Ctrl+Z restent libres, et
 * Ctrl+A sélectionne le texte du champ en cours d'édition.
 */

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

export type LockdownRules = { block_context_menu: boolean; block_clipboard: boolean };

const EDITABLE = "input, textarea, [contenteditable='true']";
const CLIPBOARD_KEYS = new Set(["c", "x", "v", "p", "s"]); // copier, couper, coller, imprimer, enregistrer

function inField(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(EDITABLE) !== null;
}

/** Renvoie le dernier message de blocage (pour un bref avertissement), ou null. */
export function useLockdown(rules: LockdownRules, active: boolean): string | null {
  const [notice, setNotice] = useState<string | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!active || (!rules.block_clipboard && !rules.block_context_menu)) return;
    const tell = (text: string) => {
      setNotice(text);
      if (hideTimer.current) clearTimeout(hideTimer.current);
      hideTimer.current = setTimeout(() => setNotice(null), 3000);
    };
    const block = (e: Event, text: string) => {
      e.preventDefault();
      tell(text);
    };
    const handlers: [string, (e: Event) => void][] = [];
    if (rules.block_context_menu) {
      handlers.push(["contextmenu", (e) => block(e, "Le clic droit est désactivé pendant cet examen.")]);
    }
    if (rules.block_clipboard) {
      const clip = "Le copier-coller est désactivé pendant cet examen.";
      handlers.push(["copy", (e) => block(e, clip)], ["cut", (e) => block(e, clip)], ["paste", (e) => block(e, clip)]);
      handlers.push(["dragstart", (e) => block(e, clip)], ["drop", (e) => block(e, clip)]);
      // Sélectionner du texte hors des champs de réponse (énoncé, propositions) : inutile pour répondre.
      handlers.push(["selectstart", (e) => !inField(e.target) && e.preventDefault()]);
      handlers.push([
        "keydown",
        (event) => {
          const e = event as KeyboardEvent;
          if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
          const key = e.key.toLowerCase();
          if (CLIPBOARD_KEYS.has(key)) block(e, key === "p" ? "L'impression est désactivée pendant cet examen." : key === "s" ? "L'enregistrement de la page est désactivé pendant cet examen." : clip);
          else if (key === "a" && !inField(e.target)) block(e, "La sélection de la page est désactivée pendant cet examen.");
        },
      ]);
    }
    // Phase de capture : avant les gestionnaires de la page, y compris dans les champs.
    handlers.forEach(([type, fn]) => document.addEventListener(type, fn, true));
    const printing = () => tell("L'impression est désactivée pendant cet examen.");
    if (rules.block_clipboard) window.addEventListener("beforeprint", printing);
    return () => {
      handlers.forEach(([type, fn]) => document.removeEventListener(type, fn, true));
      window.removeEventListener("beforeprint", printing);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, [active, rules.block_clipboard, rules.block_context_menu]);

  return notice;
}

function subscribeFullscreen(cb: () => void) {
  document.addEventListener("fullscreenchange", cb);
  return () => document.removeEventListener("fullscreenchange", cb);
}

/** Vrai quand la page est réellement en plein écran (confirmé par le navigateur). */
export function useFullscreen(): boolean {
  return useSyncExternalStore(subscribeFullscreen, () => document.fullscreenElement !== null, () => false);
}

/** Demande le plein écran et renvoie ce que le navigateur confirme réellement. */
export async function enterFullscreen(): Promise<boolean> {
  if (!document.fullscreenEnabled) return false;
  try {
    await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    return false;
  }
  return document.fullscreenElement !== null;
}

export const fullscreenSupported = () => typeof document !== "undefined" && document.fullscreenEnabled;

/** Règlement présenté à l'étudiant avant de commencer (les restrictions, pas la surveillance). */
export function describeRules(p: { fullscreen_required: boolean; block_clipboard: boolean; block_context_menu: boolean; exit_code_required: boolean; max_exits: number | null; exits_action: string }): string[] {
  const out: string[] = [];
  if (p.fullscreen_required) out.push("L'examen se passe en plein écran : il faut l'accepter pour commencer, et les questions sont masquées hors plein écran.");
  if (p.block_clipboard) out.push("Copier, couper, coller, imprimer et enregistrer la page sont désactivés.");
  if (p.block_context_menu) out.push("Le clic droit est désactivé.");
  if (p.max_exits !== null) {
    out.push(
      `Sorties tolérées (onglet quitté, plein écran quitté) : ${p.max_exits}. ` +
        (p.exits_action === "submit" ? "Au-delà, la copie est remise d'office avec les réponses enregistrées." : "Au-delà, votre enseignant en est informé."),
    );
  }
  if (p.exit_code_required) out.push("Pour quitter l'examen avant la fin, il faut un code remis par l'enseignant ; la copie est alors remise définitivement.");
  return out;
}
