import clsx from "clsx";
import Link from "next/link";

/** Marque : une copie, sa marge rouge et un trait d'encre validé. */
export function Logomark({ className, outlined }: { className?: string; outlined?: boolean }) {
  return (
    <svg viewBox="0 0 32 32" className={clsx("shrink-0", className)} aria-hidden>
      <rect x="4" y="3" width="24" height="26" rx="3" fill="#fbfcfe" stroke={outlined ? "#14204a" : "none"} strokeWidth="1.4" />
      <path d="M10.5 3v26" stroke="#c42f45" strokeWidth="1.6" />
      <path d="M14 11h10M14 15.5h10" stroke="#d5ddf0" strokeWidth="1.4" strokeLinecap="round" />
      <path d="m14.5 21.2 3 2.8 6.2-6.6" fill="none" stroke="#1f3a93" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Brand({ tone = "light", href = "/" }: { tone?: "light" | "night"; href?: string }) {
  return (
    <Link href={href} className={clsx("inline-flex items-center gap-2.5 rounded", tone === "night" ? "text-white" : "text-ink-deep")}>
      <Logomark className="size-8" outlined={tone === "light"} />
      <span className="font-serif text-xl font-semibold tracking-tight">ExamSafe</span>
    </Link>
  );
}
