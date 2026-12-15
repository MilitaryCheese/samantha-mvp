"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Inbox, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { MIME } from "@/lib/documents/file-types";
import { NEW_PATIENT_CATEGORY, type StoreIn } from "@/lib/rules/routing";
import { QUEUE_TABS, type QueueItem, type QueueTab } from "@/lib/review/types";
import { ConfidenceDot, Kbd, STATUS_LABEL } from "./bits";

export type BulkAction =
  | { action: "approve_high"; ids: string[] }
  | { action: "set_store_in"; ids: string[]; storeIn: StoreIn }
  | { action: "delete"; ids: string[] }
  | { action: "restore"; ids: string[] }
  | { action: "import_ready"; ids: string[] }
  | { action: "merge"; ids: string[] };

export function QueuePanel({
  tab,
  counts,
  items,
  selectedId,
  checked,
  onCheck,
  onCheckAll,
  onBulk,
  bulkBusy,
  bulkMessage,
}: {
  tab: QueueTab;
  counts: Record<QueueTab, number>;
  items: QueueItem[];
  selectedId: string | null;
  checked: Set<string>;
  onCheck: (id: string, on: boolean) => void;
  onCheckAll: (on: boolean) => void;
  onBulk: (action: BulkAction) => void;
  bulkBusy: boolean;
  bulkMessage: string | null;
}) {
  const allChecked = items.length > 0 && items.every((i) => checked.has(i.id));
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

      {items.length > 0 && (
        <BulkBar tab={tab} items={items} checked={checked} allChecked={allChecked} onCheckAll={onCheckAll} onBulk={onBulk} busy={bulkBusy} message={bulkMessage} />
      )}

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
                <QueueRow item={item} tab={tab} selected={item.id === selectedId} checked={checked.has(item.id)} onCheck={(on) => onCheck(item.id, on)} />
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

function BulkBar({
  tab,
  items,
  checked,
  allChecked,
  onCheckAll,
  onBulk,
  busy,
  message,
}: {
  tab: QueueTab;
  items: QueueItem[];
  checked: Set<string>;
  allChecked: boolean;
  onCheckAll: (on: boolean) => void;
  onBulk: (action: BulkAction) => void;
  busy: boolean;
  message: string | null;
}) {
  const ids = items.filter((i) => checked.has(i.id)).map((i) => i.id); // queue order
  const selected = items.filter((i) => checked.has(i.id));
  const editableTab = tab === "needs_review" || tab === "ready";
  const allPdf = selected.every((i) => i.mimeType === MIME.pdf);
  const mergeTitle = !allPdf ? "Split and merge are available for PDFs only" : ids.length < 2 ? "Select two or more PDFs to merge" : "Merge into one document, in queue order";

  return (
    <div className="shrink-0 space-y-2 border-b px-3 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={allChecked} onChange={(e) => onCheckAll(e.target.checked)} className="size-3.5 accent-foreground" />
          {ids.length ? `${ids.length} selected` : "Select all"}
        </label>
        {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {tab === "needs_review" && (
          <QButton
            onClick={() => onBulk({ action: "approve_high", ids: ids.length ? ids : items.map((i) => i.id) })}
            disabled={busy}
            title="Approve documents where every required field is high confidence (or already checked by you). New patient forms always need review."
          >
            Approve high-confidence{ids.length ? "" : " (all)"}
          </QButton>
        )}
        {tab === "ready" && items.length > 0 && (
          <QButton
            onClick={() => onBulk({ action: "import_ready", ids: ids.length ? ids : items.map((i) => i.id) })}
            disabled={busy}
            tone="primary"
            title="Send approved documents to Best Practice. Each one is checked again before it's sent."
          >
            Import {ids.length ? "selected" : "all"} ({ids.length || items.length})
          </QButton>
        )}
        {ids.length > 0 && editableTab && (
          <>
            <QButton onClick={() => onBulk({ action: "set_store_in", ids, storeIn: "correspondence" })} disabled={busy} title="Set Store in → Correspondence">
              → Correspondence
            </QButton>
            <QButton onClick={() => onBulk({ action: "set_store_in", ids, storeIn: "investigations" })} disabled={busy} title="Set Store in → Investigations">
              → Investigations
            </QButton>
          </>
        )}
        {ids.length > 0 && (editableTab || tab === "failed") && (
          <>
            <span title={mergeTitle}>
              <QButton onClick={() => onBulk({ action: "merge", ids })} disabled={busy || ids.length < 2 || !allPdf}>
                Merge
              </QButton>
            </span>
            <QButton onClick={() => onBulk({ action: "delete", ids })} disabled={busy} tone="danger">
              Delete
            </QButton>
          </>
        )}
        {ids.length > 0 && tab === "recycle_bin" && (
          <QButton onClick={() => onBulk({ action: "restore", ids })} disabled={busy}>
            Restore
          </QButton>
        )}
      </div>
      {message && <p className="text-xs text-muted-foreground">{message}</p>}
    </div>
  );
}

function QButton({
  children,
  onClick,
  disabled,
  title,
  tone,
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  tone?: "danger" | "primary";
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={cn(
        "rounded-md border px-2 py-1 text-xs font-medium transition-colors disabled:pointer-events-none disabled:opacity-50",
        tone === "primary" ? "border-foreground bg-foreground text-background hover:bg-foreground/90" : "bg-background hover:bg-muted",
        tone === "danger" && "text-red-700 hover:bg-red-50",
      )}
    >
      {children}
    </button>
  );
}

function QueueRow({
  item,
  tab,
  selected,
  checked,
  onCheck,
}: {
  item: QueueItem;
  tab: QueueTab;
  selected: boolean;
  checked: boolean;
  onCheck: (on: boolean) => void;
}) {
  const status = STATUS_LABEL[item.status];
  const isNewPt = item.category === NEW_PATIENT_CATEGORY;
  const reading = item.status === "uploaded" || item.status === "processing";
  const patient =
    item.patientName ??
    (reading || item.status === "failed" ? null : isNewPt ? "New patient" : item.patientMatch === "ambiguous" ? "Possible matches" : "Unmatched");

  return (
    <div className={cn("flex border-b border-l-2 transition-colors", selected ? "border-l-foreground bg-background" : "border-l-transparent hover:bg-background/60")}>
      <label className="relative flex items-start pt-3 pl-3">
        <span className="sr-only">Select {item.filename}</span>
        <input type="checkbox" checked={checked} onChange={(e) => onCheck(e.target.checked)} className="size-3.5 accent-foreground" />
      </label>
      <Link href={`/review?tab=${tab}&doc=${item.id}`} aria-current={selected ? "true" : undefined} scroll={false} className="block min-w-0 flex-1 px-3 py-2.5">
        <div className="flex items-center gap-2">
          {reading ? <Loader2 className="size-2.5 shrink-0 animate-spin text-muted-foreground" /> : <ConfidenceDot band={item.band} />}
          <span className="truncate text-sm font-medium" title={item.filename}>
            {item.filename}
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2 pl-4 text-xs">
          <span className={cn("truncate", item.patientName ? "text-foreground/80" : "text-muted-foreground italic")}>{patient ?? status.label}</span>
        </div>
        <div className="mt-0.5 flex items-center justify-between gap-2 pl-4 text-xs text-muted-foreground">
          <span className="truncate">{item.category ?? "—"}</span>
          {tab === "needs_review" && item.status !== "needs_review" ? <span className="shrink-0">{status.label}</span> : null}
        </div>
      </Link>
    </div>
  );
}
