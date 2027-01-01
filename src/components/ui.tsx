import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { ComponentProps, ReactNode } from "react";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

// shadcn/ui-style primitives (pattern: cva variants + Slot), themed with Torch tokens.
const button = cva(
  "inline-flex items-center justify-center gap-2 text-center rounded-[12px] text-[15px] font-semibold min-h-11 px-4 transition-colors disabled:opacity-50 disabled:pointer-events-none",
  {
    variants: {
      variant: {
        primary: "bg-gradient-to-b from-[#f26419] to-[#c2410c] text-white shadow-[0_10px_26px_-12px_rgba(255,106,39,.9)] ring-1 ring-inset ring-[#ff8a3d]/60 hover:brightness-110",
        secondary: "bg-white/[.04] border border-white/12 text-fg hover:border-ember/60 hover:bg-ember/10",
        ghost: "text-muted hover:text-fg hover:bg-elevated",
        danger: "bg-bad/15 border border-bad/50 text-bad hover:bg-bad/25",
      },
      size: { sm: "min-h-9 px-3 text-sm", md: "", lg: "min-h-12 px-5 text-base" },
    },
    defaultVariants: { variant: "secondary", size: "md" },
  },
);

export function Button({ className, variant, size, asChild, ...p }: ComponentProps<"button"> & VariantProps<typeof button> & { asChild?: boolean }) {
  const C = asChild ? Slot : "button";
  return <C className={cn(button({ variant, size }), className)} {...p} />;
}

export function Card({ className, ...p }: ComponentProps<"section">) {
  return <section className={cn("card min-w-0 p-4 sm:p-5", className)} {...p} />;
}

export function CardTitle({ icon, title, subtitle, action }: { icon?: ReactNode; title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start gap-3">
      {icon && <div className="mt-0.5 text-ember">{icon}</div>}
      <div className="min-w-36 flex-1">
        <h2 className={cn("text-[17px] font-bold leading-tight", !icon && "title-bar")}>{title}</h2>
        {subtitle && <p className="mt-0.5 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

const TONES: Record<string, string> = {
  ok: "bg-ok/12 text-ok border-ok/40",
  warn: "bg-warn/12 text-warn border-warn/40",
  bad: "bg-bad/12 text-bad border-bad/40",
  info: "bg-info/12 text-info border-info/40",
  ember: "bg-ember/12 text-ember border-ember/40",
  muted: "bg-elevated text-muted border-line",
};

export function Badge({ tone = "muted", children, className }: { tone?: keyof typeof TONES; children: ReactNode; className?: string }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold", TONES[tone], className)}>{children}</span>;
}

/** Status → tone + plain-language label. Color is never the only signal: text always shown. */
export const POST_STATUS: Record<string, { tone: keyof typeof TONES; label: string }> = {
  DRAFT: { tone: "muted", label: "Draft" },
  AWAITING_APPROVAL: { tone: "warn", label: "Awaiting approval" },
  APPROVED: { tone: "info", label: "Approved" },
  SCHEDULED: { tone: "info", label: "Scheduled" },
  QUEUED: { tone: "info", label: "Queued" },
  RENDERING: { tone: "info", label: "Preparing media" },
  MEDIA_READY: { tone: "info", label: "Media ready" },
  SENDING: { tone: "ember", label: "Sending" },
  PROVIDER_ACCEPTED: { tone: "ok", label: "Accepted by LinkedIn" },
  VERIFIED: { tone: "ok", label: "Verified" },
  RETRY_WAIT: { tone: "warn", label: "Retrying" },
  REAUTH_REQUIRED: { tone: "bad", label: "Reconnect needed" },
  BLOCKED: { tone: "bad", label: "Held" },
  FAILED: { tone: "bad", label: "Failed" },
  NEEDS_RECONCILIATION: { tone: "bad", label: "Check LinkedIn" },
  CANCELLED: { tone: "muted", label: "Cancelled" },
  MISSED: { tone: "warn", label: "Missed" },
};

export function StatusBadge({ status }: { status: string }) {
  const s = POST_STATUS[status] ?? { tone: "muted" as const, label: status };
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-[12px] border border-dashed border-line p-6 text-center">
      <p className="font-semibold">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-[28px]">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted sm:text-[15px]">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function fmtDate(d: Date | string | null | undefined, tz: string, withTime = true) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-GB", { timeZone: tz, day: "2-digit", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}) }).format(new Date(d));
}

/** One vocabulary for capability states across the app. Text always accompanies colour. */
export const CAPABILITY: Record<string, { tone: "ok" | "warn" | "bad" | "info" | "muted" | "ember"; label: string }> = {
  ready: { tone: "ok", label: "Ready" },
  connected: { tone: "ok", label: "Connected" },
  disconnected: { tone: "muted", label: "Disconnected" },
  not_configured: { tone: "warn", label: "Not configured" },
  needs_connection: { tone: "warn", label: "Needs connection" },
  permission_restricted: { tone: "bad", label: "Permission restricted" },
  unavailable: { tone: "muted", label: "Unavailable" },
  simulated: { tone: "info", label: "Simulated (tests only)" },
  error: { tone: "bad", label: "Error" },
  ok: { tone: "ok", label: "OK" },
  skipped: { tone: "muted", label: "Skipped" },
};
export function CapabilityBadge({ status, label }: { status: string; label?: string }) {
  const c = CAPABILITY[status] ?? { tone: "muted" as const, label: status };
  return <Badge tone={c.tone}>{label ?? c.label}</Badge>;
}
