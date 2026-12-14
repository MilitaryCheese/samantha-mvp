"use client";

import { useCallback, useRef, useState } from "react";
import Link from "next/link";
import { CheckCircle2, CircleAlert, FileText, Image as ImageIcon, Loader2, RotateCcw, UploadCloud, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import {
  ACCEPT_ATTRIBUTE,
  MAX_FILE_BYTES,
  MAX_FILES_PER_BATCH,
  REJECTED_TYPE_MESSAGE,
  detectMime,
  type AcceptedMime,
} from "@/lib/documents/file-types";
import { formatAuDate } from "@/lib/dates";
import { runWithConcurrency, sha256Hex, sleep } from "@/lib/queue";
import type { StoreIn } from "@/lib/rules/routing";
import type { UploadRegistration } from "@/app/api/uploads/route";
import type { ProcessSummary } from "@/lib/documents/process";

// Free tier is roughly 10 requests/min; 3 in flight keeps us under it.
const CONCURRENCY = 3;
const RATE_LIMIT_BACKOFF_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

type Status = "ready" | "rejected" | "uploading" | "queued" | "processing" | "waiting" | "done" | "failed";

type Item = {
  clientId: string;
  file: File;
  mime: AcceptedMime | null;
  status: Status;
  message?: string;
  documentId?: string;
  duplicateOf?: string | null;
  summary?: ProcessSummary;
};

const STORE_IN_OPTIONS: { value: StoreIn | null; label: string }[] = [
  { value: null, label: "Auto (by category)" },
  { value: "correspondence", label: "Correspondence" },
  { value: "investigations", label: "Investigations" },
];

export function UploadPanel() {
  const [items, setItems] = useState<Item[]>([]);
  const [storeIn, setStoreIn] = useState<StoreIn | null>(null);
  const [dragging, setDragging] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const update = useCallback((clientId: string, patch: Partial<Item>) => {
    setItems((prev) => prev.map((it) => (it.clientId === clientId ? { ...it, ...patch } : it)));
  }, []);

  function addFiles(list: FileList | File[]) {
    setError(null);
    const added: Item[] = Array.from(list).map((file) => {
      const mime = detectMime(file.name, file.type);
      const clientId = crypto.randomUUID();
      if (!mime) return { clientId, file, mime, status: "rejected", message: REJECTED_TYPE_MESSAGE };
      if (file.size > MAX_FILE_BYTES) return { clientId, file, mime, status: "rejected", message: "Larger than 25 MB." };
      if (file.size === 0) return { clientId, file, mime, status: "rejected", message: "This file is empty." };
      return { clientId, file, mime, status: "ready" };
    });
    setItems((prev) => [...prev, ...added]);
  }

  const processOne = useCallback(
    async (clientId: string, documentId: string) => {
      for (let attempt = 0; ; attempt++) {
        update(clientId, { status: "processing", message: undefined });
        const res = await fetch(`/api/documents/${documentId}/process`, { method: "POST" });
        if (res.status === 429 && attempt < RATE_LIMIT_BACKOFF_MS.length) {
          const wait = RATE_LIMIT_BACKOFF_MS[attempt];
          update(clientId, { status: "waiting", message: `AI service busy, retrying in ${wait / 1000}s` });
          await sleep(wait);
          continue;
        }
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          update(clientId, { status: "failed", message: body.error ?? "Processing failed." });
          return;
        }
        const summary = body as ProcessSummary;
        console.groupCollapsed(`[Samantha] ${summary.status === "failed" ? "✗" : "✓"} ${documentId} – ${summary.category ?? summary.error ?? ""}`);
        console.log("summary", summary);
        if (summary.extraction) console.log("extraction JSON\n" + JSON.stringify(summary.extraction, null, 2));
        console.groupEnd();
        update(clientId, summary.status === "failed"
          ? { status: "failed", message: summary.error, summary }
          : { status: "done", summary });
        return;
      }
    },
    [update],
  );

  async function start() {
    const ready = items.filter((it) => it.status === "ready" && it.mime);
    if (!ready.length) return;
    if (ready.length > MAX_FILES_PER_BATCH) {
      setError(`Upload up to ${MAX_FILES_PER_BATCH} files at a time.`);
      return;
    }
    setRunning(true);
    setError(null);
    for (const it of ready) update(it.clientId, { status: "uploading", message: "Preparing…" });

    try {
      const files = await Promise.all(
        ready.map(async (it) => ({
          clientId: it.clientId,
          name: it.file.name,
          size: it.file.size,
          mimeType: it.mime as string,
          sha256: await sha256Hex(it.file),
        })),
      );

      const res = await fetch("/api/uploads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultStoreIn: storeIn, files }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Upload failed.");
      const registration = body as UploadRegistration;
      const byClient = new Map(registration.files.map((f) => [f.clientId, f]));
      const supabase = createClient();

      await runWithConcurrency(ready, CONCURRENCY, async (it) => {
        const reg = byClient.get(it.clientId);
        if (!reg) {
          update(it.clientId, { status: "failed", message: "Couldn't prepare the upload." });
          return;
        }
        update(it.clientId, { status: "uploading", message: undefined, documentId: reg.documentId, duplicateOf: reg.duplicateOf });
        const { error: upErr } = await supabase.storage
          .from("documents")
          .uploadToSignedUrl(reg.path, reg.token, it.file, { contentType: it.mime ?? undefined });
        if (upErr) {
          update(it.clientId, { status: "failed", message: `Upload failed: ${upErr.message}` });
          return;
        }
        await processOne(it.clientId, reg.documentId);
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "Upload failed.";
      setError(message);
      setItems((prev) => prev.map((it) => (it.status === "uploading" && !it.documentId ? { ...it, status: "ready", message: undefined } : it)));
    } finally {
      setRunning(false);
    }
  }

  async function retry(it: Item) {
    if (!it.documentId) return;
    setRunning(true);
    await processOne(it.clientId, it.documentId);
    setRunning(false);
  }

  const readyCount = items.filter((it) => it.status === "ready").length;
  const doneCount = items.filter((it) => it.status === "done").length;
  const activeCount = items.filter((it) => ["uploading", "processing", "waiting"].includes(it.status)).length;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 py-10">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Upload documents</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Samantha reads each document and prepares it for filing. You review everything before it goes into Best Practice.
        </p>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        }}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed px-6 py-14 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
          dragging ? "border-foreground/40 bg-muted" : "border-border hover:border-foreground/25 hover:bg-muted/50",
        )}
      >
        <UploadCloud className="size-8 text-muted-foreground" aria-hidden />
        <div>
          <p className="text-sm font-medium">Drop files here, or click to choose</p>
          <p className="mt-1 text-xs text-muted-foreground">PDF, Word (.docx), JPG or PNG · up to 25 MB each</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept={ACCEPT_ATTRIBUTE}
          className="sr-only"
          onChange={(e) => {
            if (e.target.files?.length) addFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">Store in for this batch</legend>
        <div className="inline-flex w-fit rounded-lg border p-0.5" role="radiogroup">
          {STORE_IN_OPTIONS.map((opt) => {
            const selected = storeIn === opt.value;
            return (
              <button
                key={opt.label}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={running}
                onClick={() => setStoreIn(opt.value)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors disabled:opacity-50",
                  selected ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-muted-foreground">
          {storeIn
            ? "Every document in this batch will be stored here. You can still change it per document."
            : "Each document goes to the section its category usually uses."}
        </p>
      </fieldset>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {items.length ? (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <p className="text-sm text-muted-foreground">
              {activeCount
                ? `Processing ${activeCount} of ${items.length}…`
                : doneCount
                  ? `${doneCount} ready for review`
                  : `${items.length} file${items.length === 1 ? "" : "s"}`}
            </p>
            <div className="flex items-center gap-2">
              {doneCount && !activeCount ? (
                <Link href="/review" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Go to review
                </Link>
              ) : null}
              <Button size="sm" onClick={start} disabled={!readyCount || running}>
                {running ? "Working…" : readyCount ? `Upload ${readyCount} file${readyCount === 1 ? "" : "s"}` : "Upload"}
              </Button>
            </div>
          </div>

          <ul className="divide-y rounded-xl border">
            {items.map((it) => (
              <FileRow
                key={it.clientId}
                item={it}
                onRemove={() => setItems((prev) => prev.filter((p) => p.clientId !== it.clientId))}
                onRetry={() => retry(it)}
                busy={running}
              />
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function FileRow({ item, onRemove, onRetry, busy }: { item: Item; onRemove: () => void; onRetry: () => void; busy: boolean }) {
  const Icon = item.mime?.startsWith("image/") ? ImageIcon : FileText;
  const s = item.summary;

  return (
    <li className="flex items-center gap-4 px-4 py-3">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{item.file.name}</p>
        <p className={cn("mt-0.5 truncate text-xs", item.status === "failed" || item.status === "rejected" ? "text-destructive" : "text-muted-foreground")}>
          {item.status === "done" && s
            ? [s.category ?? "Uncategorised", s.subject, s.patientName, s.reportDate ? formatAuDate(s.reportDate) : null]
                .filter(Boolean)
                .join(" · ") + (s.status === "imported" ? " · Auto-imported" : "")
            : (item.message ?? STATUS_TEXT[item.status])}
          {item.duplicateOf && item.status !== "rejected" ? ` · Same file as ${item.duplicateOf}` : ""}
        </p>
      </div>
      <StatusBadge status={item.status} />
      {item.status === "failed" && item.documentId ? (
        <Button variant="ghost" size="icon-sm" onClick={onRetry} disabled={busy} aria-label="Retry" title="Retry">
          <RotateCcw />
        </Button>
      ) : null}
      {item.status === "ready" || item.status === "rejected" ? (
        <Button variant="ghost" size="icon-sm" onClick={onRemove} aria-label="Remove" title="Remove">
          <X />
        </Button>
      ) : null}
    </li>
  );
}

const STATUS_TEXT: Record<Status, string> = {
  ready: "Ready to upload",
  rejected: "Not accepted",
  uploading: "Uploading…",
  queued: "Queued",
  processing: "Reading document…",
  waiting: "Waiting for AI service…",
  done: "Ready for review",
  failed: "Failed",
};

function StatusBadge({ status }: { status: Status }) {
  if (status === "done") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-label="Ready for review" />;
  if (status === "failed" || status === "rejected")
    return <CircleAlert className="size-4 shrink-0 text-destructive" aria-label="Problem" />;
  if (status === "uploading" || status === "processing" || status === "waiting")
    return <Loader2 className="size-4 shrink-0 animate-spin text-muted-foreground" aria-label="In progress" />;
  return null;
}
