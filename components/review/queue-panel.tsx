"use client";

import Link from "next/link";
import { Inbox } from "lucide-react";
import { cn } from "@/lib/utils";
import { NEW_PATIENT_CATEGORY } from "@/lib/rules/routing";
import { QUEUE_TABS, type QueueItem, type QueueTab } from "@/lib/review/types";
import { ConfidenceDot, Kbd, STATUS_LABEL } from "./bits";

export function QueuePanel({
  tab,
  counts,
  items,
  selectedId,
}: {
  tab: QueueTab;
  counts: Record<QueueTab, number>;
  items: QueueItem[];
  selectedId: string | null;
}) {
  return (
    <aside aria-label="Queue" className="flex min-h-0 flex-col border-r bg-muted/20">
      <nav aria-label="Queue tabs" className="shrink-0 border-b px-2 py-2">
        <ul className="flex flex-col gap-0.5">
          {QUEUE_TABS.map((t) => (
            <li key={t.id}>
              <Link
                href={`/review?tab=${t.id}`}
                aria-current={t.id === tab ? "page" : undefined}
                className={cn(
                  "flex items-center justify-between rounded-md px-2.5 py-1.5 text-sm transition-colors",
                  t.id === tab ? "bg-background font-medium shadow-sm ring-1 ring-foreground/10" : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                )}
              >
                {t.label}
                <span className="text-xs tabular-nums text-muted-foreground">{counts[t.id]}</span>
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {items.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-16 text-center text-sm text-muted-foreground">
            <Inbox className="size-5" />
            Nothing here.
          </div>
        ) : (
          <ul>
            {items.map((item) => (
              <li key={item.id}>
                <QueueRow item={item} tab={tab} selected={item.id === selectedId} />
              </li>
            ))}
          </ul>
        )}
      </div>

      <footer className="shrink-0 space-y-1 border-t px-3 py-2.5 text-[0.6875rem] text-muted-foreground">
        <p className="flex items-center gap-1.5">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> next / previous
        </p>
        <p className="flex items-center gap-1.5">
          <Kbd>↵</Kbd> approve <span className="mx-1">·</span> <Kbd>⌘</Kbd>
          <Kbd>↵</Kbd> import
        </p>
      </footer>
    </aside>
  );
}

function QueueRow({ item, tab, selected }: { item: QueueItem; tab: QueueTab; selected: boolean }) {
  const status = STATUS_LABEL[item.status];
  const isNewPt = item.category === NEW_PATIENT_CATEGORY;
  const patient =
    item.patientName ??
    (item.status === "uploaded" || item.status === "processing" || item.status === "failed"
      ? null
      : isNewPt
        ? "New patient"
        : item.patientMatch === "ambiguous"
          ? "Possible matches"
          : "Unmatched");

  return (
    <Link
      href={`/review?tab=${tab}&doc=${item.id}`}
      aria-current={selected ? "true" : undefined}
      scroll={false}
      className={cn(
        "block border-b border-l-2 px-3 py-2.5 transition-colors",
        selected ? "border-l-foreground bg-background" : "border-l-transparent hover:bg-background/60",
      )}
    >
      <div className="flex items-center gap-2">
        <ConfidenceDot band={item.band} />
        <span className="truncate text-sm font-medium" title={item.filename}>
          {item.filename}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2 pl-4 text-xs">
        <span className={cn("truncate", item.patientName ? "text-foreground/80" : "text-muted-foreground italic")}>
          {patient ?? status.label}
        </span>
      </div>
      <div className="mt-0.5 flex items-center justify-between gap-2 pl-4 text-xs text-muted-foreground">
        <span className="truncate">{item.category ?? "—"}</span>
        {tab === "needs_review" && item.status !== "needs_review" ? <span className="shrink-0">{status.label}</span> : null}
      </div>
    </Link>
  );
}
