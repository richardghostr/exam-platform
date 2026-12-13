"use client";

import { useEffect, useState } from "react";

/** Heure courante, rafraîchie toutes les `every` ms : pour les « ferme dans 2 heures » sans rendu impur. */
export function useNow(every = 60_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}
