"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { applyCategory, evidenceFor, FIELD_LABEL, missingForFiling, type FilingValues } from "@/lib/review/fields";
import type { FieldKey } from "@/lib/rules/confidence";
import type { QueueItem, QueueTab, Reference, ReviewDetail } from "@/lib/review/types";
import { parseAuDate } from "@/lib/dates";
import { DocumentViewer } from "./document-viewer";
import { FieldPanel, type FieldEdit } from "./field-panel";
import type { NewPatientForm } from "./patient-card";
import { QueuePanel, type BulkAction } from "./queue-panel";
import { processDocuments } from "./process-client";

type Busy = "approve" | "import" | "process" | "save" | "delete" | null;
type BulkResult = { done: string[]; skipped: { id: string; reason: string }[] };

function summarise(action: BulkAction["action"], r: BulkResult): string {
  const verb = { approve_high: "Approved", set_store_in: "Updated", delete: "Moved to recycle bin:", restore: "Restored", merge: "Merged", import_ready: "Imported" }[action];
  let msg = `${verb} ${r.done.length}.`;
  if (r.skipped.length) {
    const counts = new Map<string, number>();
    r.skipped.forEach((s) => counts.set(s.reason, (counts.get(s.reason) ?? 0) + 1));
    const [reason] = [...counts].sort((a, b) => b[1] - a[1])[0];
    msg += ` ${r.skipped.length} ${action === "import_ready" ? "not imported" : "left"}${action === "approve_high" ? " for review" : ""} – mostly: ${reason}.`;
  }
  return msg;
}

export function ReviewWorkspace({
  tab,
  counts,
  items,
  detail,
  reference,
}: {
  tab: QueueTab;
  counts: Record<QueueTab, number>;
  items: QueueItem[];
  detail: ReviewDetail | null;
  reference: Reference;
}) {
  const router = useRouter();
  const index = detail ? items.findIndex((i) => i.id === detail.id) : -1;
  const hrefFor = useCallback((id: string | null) => (id ? `/review?tab=${tab}&doc=${id}` : `/review?tab=${tab}`), [tab]);

  const go = useCallback(
    (delta: number) => {
      const next = items[index + delta];
      if (next) router.push(hrefFor(next.id), { scroll: false });
    },
    [items, index, router, hrefFor],
  );

  /** After a document leaves this tab, open the next one (or the previous one at the end). */
  const advance = useCallback(() => {
    const next = items[index + 1] ?? items[index - 1] ?? null;
    router.push(hrefFor(next?.id ?? null), { scroll: false });
    router.refresh();
  }, [items, index, router, hrefFor]);

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkMessage, setBulkMessage] = useState<string | null>(null);

  const onCheck = (id: string, on: boolean) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  async function bulk(a: BulkAction) {
    setBulkBusy(true);
    setBulkMessage(null);
    try {
      if (a.action === "merge") {
        const res = await fetch("/api/documents/merge", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: a.ids }) });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return setBulkMessage(data.error ?? "Merge failed.");
        setChecked(new Set());
        setBulkMessage(`Merged ${a.ids.length} documents. Samantha is reading the new one…`);
        router.push(`/review?tab=needs_review&doc=${data.documentId}`, { scroll: false });
        void processDocuments([data.documentId], () => router.refresh());
        return;
      }
      const res = await fetch("/api/documents/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(a) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setBulkMessage(data.error ?? "Something went wrong.");
      setBulkMessage(summarise(a.action, data as BulkResult));
      setChecked(new Set());
      const movedCurrent = detail && a.action !== "set_store_in" && (data as BulkResult).done.includes(detail.id);
      if (movedCurrent) {
        const rest = items.filter((i) => !(data as BulkResult).done.includes(i.id));
        router.push(hrefFor(rest[0]?.id ?? null), { scroll: false });
      }
      router.refresh();
    } finally {
      setBulkBusy(false);
    }
  }

  // Refresh while documents are still being read
  const reading = items.some((i) => i.status === "uploaded" || i.status === "processing");
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => router.refresh(), 5000);
    return () => clearInterval(t);
  }, [reading, router]);

  return (
    <div className="relative grid h-[calc(100dvh-3.5rem-1px)] grid-cols-[280px_minmax(0,1fr)_minmax(380px,420px)] overflow-hidden">
      <QueuePanel
        tab={tab}
        counts={counts}
        items={items}
        selectedId={detail?.id ?? null}
        checked={checked}
        onCheck={onCheck}
        onCheckAll={(on) => setChecked(on ? new Set(items.map((i) => i.id)) : new Set())}
        onBulk={bulk}
        bulkBusy={bulkBusy}
        bulkMessage={bulkMessage}
      />
      {detail ? (
        <DocumentWorkspace key={detail.id} detail={detail} reference={reference} onNavigate={go} onDone={advance} />
      ) : (
        <div className="col-span-2 flex items-center justify-center text-sm text-muted-foreground">
          {items.length ? "Select a document." : "No documents in this tab."}
        </div>
      )}
    </div>
  );
}

function DocumentWorkspace({
  detail,
  reference,
  onNavigate,
  onDone,
}: {
  detail: ReviewDetail;
  reference: Reference;
  onNavigate: (delta: number) => void;
  onDone: () => void;
}) {
  const router = useRouter();
  const [values, setValues] = useState(detail.values);
  const [serverValues, setServerValues] = useState(detail.values);
  if (detail.values !== serverValues) {
    // New data from the server (after refresh) wins over local state.
    setServerValues(detail.values);
    setValues(detail.values);
  }
  const [activeField, setActiveField] = useState<FieldKey | null>(null);
  const [jump, setJump] = useState<{ page: number; nonce: number } | null>(null);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);

  const evidence = activeField ? evidenceFor(activeField, detail.extraction) : [];
  const jumpTo = useCallback((page: number) => setJump({ page, nonce: Date.now() }), []);

  const activate = useCallback(
    (field: FieldKey) => {
      if (field === activeField) return;
      setActiveField(field);
      const page = evidenceFor(field, detail.extraction).find((e) => e.page)?.page;
      if (page) jumpTo(page);
    },
    [activeField, detail.extraction, jumpTo],
  );

  async function call(url: string, init?: RequestInit): Promise<{ ok: boolean; data: Record<string, unknown> }> {
    const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) setError((data as { error?: string }).error ?? "Something went wrong.");
    return { ok: res.ok, data };
  }

  async function edit(e: FieldEdit) {
    setError(null);
    setValues((v) => optimistic(v, e, reference, detail.batchDefault));
    setBusy("save");
    const { ok } = await call(`/api/documents/${detail.id}`, { method: "PATCH", body: JSON.stringify(e) });
    setBusy(null);
    if (!ok) setValues(serverValues);
    router.refresh();
  }

  async function createPatient(form: NewPatientForm): Promise<string | null> {
    const res = await fetch("/api/patients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        documentId: detail.id,
        ...form,
        dob: parseAuDate(form.dob) ?? form.dob,
        sex: form.sex || null,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error ?? "Couldn't add patient.";
    router.refresh();
    return null;
  }

  const blocked = missingForFiling(values).length > 0 || busy !== null;
  const editable = !detail.deletedAt && (detail.status === "needs_review" || detail.status === "ready");

  const approve = useCallbackRef(async () => {
    if (blocked || detail.status !== "needs_review") return;
    setBusy("approve");
    setError(null);
    const { ok } = await call(`/api/documents/${detail.id}/approve`, { method: "POST" });
    setBusy(null);
    if (ok) onDone();
  });

  const importDoc = useCallbackRef(async () => {
    if (blocked || !editable) return;
    setBusy("import");
    setError(null);
    const { ok } = await call(`/api/documents/${detail.id}/import`, { method: "POST" });
    setBusy(null);
    if (ok) onDone();
  });

  async function deleteOrRestore(action: "delete" | "restore") {
    setBusy("delete");
    setError(null);
    const { ok } = await call("/api/documents/bulk", { method: "POST", body: JSON.stringify({ action, ids: [detail.id] }) });
    setBusy(null);
    if (ok) onDone();
  }

  async function split(ranges: [number, number][]): Promise<string | null> {
    const res = await fetch(`/api/documents/${detail.id}/split`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ranges }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error ?? "Split failed.";
    const ids = data.documentIds as string[];
    router.push(`/review?tab=needs_review&doc=${ids[0]}`, { scroll: false });
    void processDocuments(ids, () => router.refresh());
    return null;
  }

  async function processDoc() {
    setBusy("process");
    setError(null);
    await call(`/api/documents/${detail.id}/process`, { method: "POST" });
    setBusy(null);
    router.refresh();
  }

  // Keyboard: J/K next/previous, Enter approve, Cmd/Ctrl+Enter import
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='listbox']")) return;
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        importDoc();
        return;
      }
      if (e.metaKey || e.ctrlKey) return;
      if (target?.closest("button, a")) return; // let Enter activate the focused control
      if (e.key === "j" || e.key === "J") onNavigate(1);
      else if (e.key === "k" || e.key === "K") onNavigate(-1);
      else if (e.key === "Enter") {
        e.preventDefault();
        approve();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [approve, importDoc, onNavigate]);

  return (
    <>
      <DocumentViewer
        detail={detail}
        fieldLabel={activeField ? FIELD_LABEL[activeField] : null}
        evidence={evidence}
        jump={jump}
        onJump={jumpTo}
      />
      <FieldPanel
        detail={detail}
        values={values}
        reference={reference}
        activeField={activeField}
        onActivate={activate}
        onEdit={edit}
        onCreatePatient={createPatient}
        onApprove={approve}
        onImport={importDoc}
        onProcess={processDoc}
        onDelete={() => deleteOrRestore("delete")}
        onRestore={() => deleteOrRestore("restore")}
        onSplit={split}
        busy={busy}
        error={error}
      />
    </>
  );
}

/** Applies an edit locally so the UI responds instantly (the server does the same). */
function optimistic(v: FilingValues, e: FieldEdit, ref: Reference, batchDefault: FilingValues["store_in"]): FilingValues {
  switch (e.field) {
    case "patient":
      return { ...v, patient_id: e.patientId };
    case "report_date":
      return { ...v, report_date: e.value };
    case "subject":
      return { ...v, subject: e.value };
    case "contact":
      return { ...v, contact_id: e.contactId, contact_free_text: e.contactId ? null : e.freeText };
    case "category": {
      const c = ref.categories.find((x) => x.id === e.categoryId);
      return c ? applyCategory(v, c, batchDefault) : v;
    }
    case "store_in":
      return { ...v, store_in: e.value, store_in_source: "manual" };
    case "practitioner":
      return { ...v, practitioner_id: e.practitionerId };
  }
}

/** Stable function identity that always calls the latest closure (for key handlers). */
function useCallbackRef<A extends unknown[]>(fn: (...args: A) => void) {
  const [ref] = useState(() => ({ current: fn }));
  useEffect(() => {
    ref.current = fn;
  });
  return useCallback((...args: A) => ref.current(...args), [ref]);
}
