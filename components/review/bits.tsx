import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { Band, FieldConfidence } from "@/lib/rules/confidence";

// Colour is reserved for confidence and status.
export const BAND_STYLE: Record<Band, { dot: string; text: string; label: string }> = {
  high: { dot: "bg-emerald-500", text: "text-emerald-700", label: "High" },
  medium: { dot: "bg-amber-500", text: "text-amber-700", label: "Medium" },
  low: { dot: "bg-red-500", text: "text-red-700", label: "Low" },
};

export function ConfidenceDot({ band, className }: { band: Band | null; className?: string }) {
  return (
    <span
      aria-label={band ? `${BAND_STYLE[band].label} confidence` : "No confidence yet"}
      className={cn("inline-block size-2 shrink-0 rounded-full", band ? BAND_STYLE[band].dot : "bg-border", className)}
    />
  );
}

/** "High · 96%" from the adjusted confidence, or "Edited" once a person has changed the field. */
export function ConfidenceBadge({ confidence, edited }: { confidence?: FieldConfidence; edited?: boolean }) {
  if (edited) {
    return <span className="text-[0.6875rem] font-medium text-muted-foreground">Edited</span>;
  }
  if (!confidence) return null;
  const s = BAND_STYLE[confidence.band];
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 text-[0.6875rem] font-medium", s.text)}
      title={confidence.reasons.join(" · ") || "Model confidence"}
    >
      <ConfidenceDot band={confidence.band} />
      {s.label} · {Math.round(confidence.adjusted * 100)}%
    </span>
  );
}

type Tone = "success" | "warning" | "danger" | "neutral" | "info";
const TONE: Record<Tone, string> = {
  success: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  warning: "bg-amber-50 text-amber-800 ring-amber-600/25",
  danger: "bg-red-50 text-red-800 ring-red-600/20",
  neutral: "bg-muted text-foreground/80 ring-foreground/10",
  info: "bg-sky-50 text-sky-800 ring-sky-600/20",
};

export function Pill({ tone, children, className }: { tone: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", TONE[tone], className)}>
      {children}
    </span>
  );
}

export const STATUS_LABEL: Record<string, { label: string; tone: Tone }> = {
  uploaded: { label: "Waiting", tone: "neutral" },
  processing: { label: "Reading…", tone: "info" },
  needs_review: { label: "Needs review", tone: "warning" },
  ready: { label: "Ready", tone: "success" },
  imported: { label: "Imported", tone: "neutral" },
  failed: { label: "Failed", tone: "danger" },
};

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border bg-background px-1 font-mono text-[0.625rem] font-medium text-muted-foreground">
      {children}
    </kbd>
  );
}
