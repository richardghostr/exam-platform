/** Formats de dates et de durées partagés (français, heure locale du navigateur). */

const day = new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", month: "short" });
const time = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
const short = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const relative = new Intl.RelativeTimeFormat("fr-FR", { numeric: "auto" });

export const formatDay = (iso: string) => day.format(new Date(iso));
export const formatTime = (iso: string) => time.format(new Date(iso));
export const formatShortDate = (iso: string) => short.format(new Date(iso));

/** « lun. 14 déc., 18:00 → 20:00 » ou, sur deux jours, « lun. 14 déc., 18:00 → mar. 15 déc., 08:00 ». */
export function formatWindow(opens: string, closes: string) {
  const a = new Date(opens);
  const b = new Date(closes);
  const sameDay = a.toDateString() === b.toDateString();
  return `${formatDay(opens)}, ${formatTime(opens)} → ${sameDay ? "" : `${formatDay(closes)}, `}${formatTime(closes)}`;
}

/** « dans 3 heures », « hier », « il y a 5 minutes » : pour situer une échéance d'un coup d'œil. */
export function formatRelative(iso: string, now = Date.now()) {
  const diff = (new Date(iso).getTime() - now) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return diff >= 0 ? "dans un instant" : "à l'instant";
  if (abs < 3600) return relative.format(Math.round(diff / 60), "minute");
  if (abs < 86400) return relative.format(Math.round(diff / 3600), "hour");
  return relative.format(Math.round(diff / 86400), "day");
}

export function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;
