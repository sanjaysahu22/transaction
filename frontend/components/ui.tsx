import type { ReactNode } from "react";

export function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-2xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/20 backdrop-blur-sm ${className}`}
    >
      {children}
    </section>
  );
}

export function SectionTitle({
  icon,
  title,
  hint,
  action,
}: {
  icon?: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-slate-300">
          {icon}
          {title}
        </h2>
        {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
      </div>
      {action}
    </div>
  );
}

const TONES = {
  blue: {
    text: "text-blue-300",
    bar: "bg-gradient-to-r from-blue-600 to-indigo-400",
    ring: "border-blue-500/40 bg-blue-500/10",
  },
  emerald: {
    text: "text-emerald-300",
    bar: "bg-gradient-to-r from-emerald-600 to-teal-400",
    ring: "border-emerald-500/40 bg-emerald-500/10",
  },
  amber: {
    text: "text-amber-300",
    bar: "bg-gradient-to-r from-amber-600 to-yellow-400",
    ring: "border-amber-500/40 bg-amber-500/10",
  },
  rose: {
    text: "text-rose-300",
    bar: "bg-gradient-to-r from-rose-600 to-pink-400",
    ring: "border-rose-500/40 bg-rose-500/10",
  },
  violet: {
    text: "text-violet-300",
    bar: "bg-gradient-to-r from-violet-600 to-fuchsia-400",
    ring: "border-violet-500/40 bg-violet-500/10",
  },
} as const;

export type Tone = keyof typeof TONES;

export function StatCard({
  label,
  value,
  hint,
  tone = "blue",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: Tone;
}) {
  const palette = TONES[tone];
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 shadow-lg shadow-black/20">
      <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </p>
      <p className={`mt-2 text-2xl font-bold tabular-nums ${palette.text}`}>
        {value}
      </p>
      {hint ? <p className="mt-1 text-[11px] text-slate-500">{hint}</p> : null}
    </div>
  );
}

export function Bar({
  value,
  max,
  tone = "blue",
}: {
  value: number;
  max: number;
  tone?: Tone;
}) {
  const pct = max > 0 ? Math.max(2, Math.min(100, (value / max) * 100)) : 0;
  const palette = TONES[tone];
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
      <div
        className={`h-full rounded-full ${palette.bar}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function EmptyState({
  title,
  message,
  action,
}: {
  title: string;
  message: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-6 py-10 text-center">
      <p className="text-sm font-semibold text-slate-300">{title}</p>
      <p className="max-w-sm text-xs leading-relaxed text-slate-500">{message}</p>
      {action}
    </div>
  );
}

export function Pill({
  children,
  tone = "slate",
}: {
  children: ReactNode;
  tone?: "slate" | "emerald" | "rose" | "amber" | "blue";
}) {
  const classes: Record<string, string> = {
    slate: "border-slate-700 bg-slate-900 text-slate-400",
    emerald: "border-emerald-800/60 bg-emerald-950/50 text-emerald-300",
    rose: "border-rose-800/60 bg-rose-950/50 text-rose-300",
    amber: "border-amber-800/60 bg-amber-950/50 text-amber-300",
    blue: "border-blue-800/60 bg-blue-950/50 text-blue-300",
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${classes[tone]}`}
    >
      {children}
    </span>
  );
}

export function Spinner({ className = "" }: { className?: string }) {
  return (
    <svg
      className={`h-3.5 w-3.5 animate-spin ${className}`}
      fill="none"
      viewBox="0 0 24 24"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
      />
    </svg>
  );
}
