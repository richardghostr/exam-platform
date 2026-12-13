"use client";

import clsx from "clsx";
import { Search } from "lucide-react";
import { forwardRef, useId } from "react";

const control = (error?: string) =>
  clsx(
    "min-h-11 w-full rounded-control border bg-white px-3 text-base text-ink-deep transition-[border-color,box-shadow] duration-150 placeholder:text-graphite-soft",
    "disabled:cursor-not-allowed disabled:bg-paper-deep disabled:text-graphite",
    "focus:shadow-[0_0_0_3px_rgb(31_58_147/0.15)] focus:outline-none focus-visible:outline-none",
    error ? "border-margin" : "border-seyes hover:border-graphite-soft/60 focus:border-ink",
  );

function Label({ htmlFor, children, optional }: { htmlFor: string; children: React.ReactNode; optional?: boolean }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-semibold text-ink-deep">
      {children}
      {optional && <span className="font-normal text-graphite-soft"> (facultatif)</span>}
    </label>
  );
}

function Help({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  if (error) return <p id={id} className="text-sm text-margin">{error}</p>;
  if (hint) return <p id={id} className="text-sm text-graphite">{hint}</p>;
  return null;
}

type FieldProps = React.InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string };

export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field({ label, hint, error, className, ...props }, ref) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <input
        ref={ref}
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-help` : undefined}
        {...props}
        className={control(error)}
      />
      <Help id={`${id}-help`} hint={hint} error={error} />
    </div>
  );
});

type SelectProps = React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string; hideLabel?: boolean };

export function Select({ label, hint, hideLabel, className, children, ...props }: SelectProps) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "text-sm font-semibold text-ink-deep"}>
        {label}
      </label>
      <select id={id} aria-describedby={hint ? `${id}-help` : undefined} {...props} className={clsx(control(), "pr-8")}>
        {children}
      </select>
      <Help id={`${id}-help`} hint={hint} />
    </div>
  );
}

type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string; error?: string };

export function Textarea({ label, hint, error, className, ...props }: TextareaProps) {
  const id = useId();
  return (
    <div className={clsx("flex flex-col gap-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? `${id}-help` : undefined}
        {...props}
        className={clsx(control(error), "min-h-24 py-2")}
      />
      <Help id={`${id}-help`} hint={hint} error={error} />
    </div>
  );
}

export function Checkbox({ label, hint, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: React.ReactNode; hint?: string }) {
  return (
    <label className={clsx("flex cursor-pointer items-start gap-3 py-1.5", props.disabled && "cursor-not-allowed opacity-70", className)}>
      <input type="checkbox" {...props} className="mt-0.5 size-[1.125rem] shrink-0 accent-ink" />
      <span>
        <span className="text-ink-deep">{label}</span>
        {hint && <span className="mt-0.5 block text-sm text-graphite">{hint}</span>}
      </span>
    </label>
  );
}

/** Champ de recherche : icône, libellé lu par les lecteurs d'écran, effacement natif. */
export function SearchField({ label, className, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return (
    <div className={clsx("relative", className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-graphite-soft" aria-hidden />
      <input id={id} type="search" placeholder={label} {...props} className={clsx(control(), "pl-9")} />
    </div>
  );
}

/** Groupe de réglages : un titre, une explication, puis les champs. */
export function Fieldset({ legend, description, children, className }: { legend: string; description?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <fieldset className={clsx("min-w-0", className)}>
      <legend className="text-[0.9375rem] font-bold text-ink-deep">{legend}</legend>
      {description && <div className="mt-1 max-w-prose text-sm text-graphite">{description}</div>}
      <div className="mt-3 flex flex-col gap-1">{children}</div>
    </fieldset>
  );
}
