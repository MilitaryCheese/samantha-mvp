"use client";

import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RotateCw, Scissors, Sparkles, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatAuDate, parseAuDate } from "@/lib/dates";
import type { FieldKey } from "@/lib/rules/confidence";
import {
  INBOX_TYPE_LABEL,
  NEW_PATIENT_CATEGORY,
  STORE_IN_LABEL,
  STORE_IN_SOURCE_LABEL,
  requiresPractitioner,
  storeInConflict,
  type StoreIn,
} from "@/lib/rules/routing";
import { FIELD_LABEL, isEdited, missingForFiling, type FilingValues } from "@/lib/review/fields";
import type { ContactOption, PractitionerOption, Reference, ReviewDetail } from "@/lib/review/types";
import { ConfidenceBadge, Kbd, Pill, STATUS_LABEL } from "./bits";
import { PatientCard, patientName, type NewPatientForm } from "./patient-card";
import { SearchSelect } from "./search-select";
import { SplitDialog } from "./split-dialog";
import { MIME } from "@/lib/documents/file-types";

export type FieldEdit =
  | { field: "patient"; patientId: string | null }
  | { field: "report_date"; value: string | null }
  | { field: "subject"; value: string }
  | { field: "contact"; contactId: string | null; freeText: string | null }
  | { field: "category"; categoryId: string }
  | { field: "store_in"; value: StoreIn }
  | { field: "practitioner"; practitionerId: string | null };

const gpName = (p: PractitionerOption) => `${p.title} ${p.first_name} ${p.last_name}`;
const contactLabel = (c: ContactOption) => [c.name, c.organisation].filter(Boolean).join(" – ");

export function FieldPanel({
  detail,
  values,
  reference,
  activeField,
  onActivate,
  onEdit,
  onCreatePatient,
  onApprove,
  onImport,
  onProcess,
  onDelete,
  onRestore,
  onSplit,
  busy,
  error,
}: {
  detail: ReviewDetail;
  values: FilingValues;
  reference: Reference;
  activeField: FieldKey | null;
  onActivate: (field: FieldKey) => void;
  onEdit: (edit: FieldEdit) => void;
  onCreatePatient: (form: NewPatientForm) => Promise<string | null>;
  onApprove: () => void;
  onImport: () => void;
  onProcess: () => void;
  onDelete: () => void;
  onRestore: () => void;
  onSplit: (ranges: [number, number][]) => Promise<string | null>;
  busy: "approve" | "import" | "process" | "save" | "delete" | null;
  error: string | null;
}) {
  const editable = !detail.deletedAt && (detail.status === "needs_review" || detail.status === "ready");
  const hasFields = editable || detail.status === "imported";
  const conf = detail.confidence?.fields ?? {};
  const s = detail.suggested;
  const category = reference.categories.find((c) => c.id === values.category_id) ?? null;
  const isNewPatientForm = category?.name === NEW_PATIENT_CATEGORY;
  const gpRequired = requiresPractitioner(values.inbox_type);
  const missing = missingForFiling(values);

  const row = (field: FieldKey, children: ReactNode, extra?: { hint?: ReactNode; hideBadge?: boolean }) => (
    <FieldRow
      key={field}
      label={FIELD_LABEL[field]}
      active={activeField === field}
      onActivate={() => onActivate(field)}
      badge={extra?.hideBadge ? null : <ConfidenceBadge confidence={conf[field]} edited={isEdited(field, values, s)} />}
      hint={extra?.hint ?? (isEdited(field, values, s) && s ? <AiSuggested text={display(field, s, reference)} /> : null)}
    >
      {children}
    </FieldRow>
  );

  const gp = reference.practitioners.find((p) => p.id === values.practitioner_id) ?? null;
  const contact = reference.contacts.find((c) => c.id === values.contact_id) ?? null;
  const storeConflict = storeInConflict({
    categoryName: category?.name ?? null,
    categoryDefault: category?.default_store_in ?? null,
    storeIn: values.store_in,
    source: values.store_in_source,
  });
  const extractedGp = detail.extraction?.addressed_gp.name.value;
  const [splitting, setSplitting] = useState(false);
  const isPdf = detail.mimeType === MIME.pdf;
  const canChange = !detail.deletedAt && ["uploaded", "needs_review", "ready", "failed"].includes(detail.status);
  const canSplit = canChange && isPdf && (detail.pageCount ?? 0) > 1;

  return (
    <aside aria-label="Filing fields" className="flex min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b px-5">
        <h2 className="text-sm font-medium">Filing details</h2>
        <Pill tone={detail.deletedAt ? "neutral" : STATUS_LABEL[detail.status].tone}>
          {detail.deletedAt ? "In recycle bin" : STATUS_LABEL[detail.status].label}
        </Pill>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {detail.extraction?.notes && hasFields && (
          <div className="mx-5 mt-4 flex gap-2 rounded-md bg-amber-50 px-3 py-2.5 text-sm text-amber-900 ring-1 ring-amber-600/20 ring-inset">
            <Sparkles className="mt-0.5 size-3.5 shrink-0" />
            <p>
              <span className="font-medium">Samantha noted: </span>
              {detail.extraction.notes}
            </p>
          </div>
        )}

        {!hasFields ? (
          <StatusMessage detail={detail} onProcess={onProcess} onRestore={onRestore} busy={busy === "process" || busy === "delete"} />
        ) : (
          <div className="divide-y">
            {row(
              "patient",
              <PatientCard
                patients={reference.patients}
                selectedId={values.patient_id}
                suggestedId={s?.patient_id ?? null}
                matchStatus={detail.patientMatch}
                candidates={detail.candidates.patient}
                extraction={detail.extraction}
                isNewPatientForm={isNewPatientForm}
                readOnly={!editable}
                onSelect={(patientId) => onEdit({ field: "patient", patientId })}
                onCreate={onCreatePatient}
              />,
            )}

            {row(
              "report_date",
              <DateInput
                key={values.report_date ?? ""}
                value={values.report_date}
                disabled={!editable}
                onSave={(iso) => onEdit({ field: "report_date", value: iso })}
              />,
            )}

            {row(
              "subject",
              <TextInput
                key={values.subject ?? ""}
                value={values.subject ?? ""}
                disabled={!editable}
                placeholder="e.g. Ultrasound left foot"
                ariaLabel="Subject"
                onSave={(v) => onEdit({ field: "subject", value: v })}
              />,
            )}

            {row(
              "contact",
              <div className="space-y-2">
                <SearchSelect
                  ariaLabel="Contact of source"
                  items={reference.contacts}
                  value={contact}
                  onChange={(c) => onEdit({ field: "contact", contactId: c?.id ?? null, freeText: c ? null : values.contact_free_text })}
                  getLabel={contactLabel}
                  placeholder="Search contacts"
                  emptyText="Not in contacts – use free text below"
                  disabled={!editable}
                />
                {!contact && (
                  <TextInput
                    key={values.contact_free_text ?? ""}
                    value={values.contact_free_text ?? ""}
                    disabled={!editable}
                    placeholder="Not in contacts – type the source"
                    ariaLabel="Contact of source (free text)"
                    onSave={(v) => onEdit({ field: "contact", contactId: null, freeText: v })}
                    prefix="Free text"
                  />
                )}
              </div>,
            )}

            {row(
              "inbox_type",
              <div>
                <p className="text-sm">{values.inbox_type ? INBOX_TYPE_LABEL[values.inbox_type] : "—"}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {values.inbox_type === "doctor_inbox"
                    ? "Filed to the patient record and sent to the GP's inbox."
                    : values.inbox_type === "patient_file"
                      ? "Filed to the patient record only."
                      : "Set by category."}{" "}
                  From category.
                </p>
              </div>,
              { hint: null, hideBadge: true },
            )}

            {row(
              "store_in",
              <div>
                <div role="radiogroup" aria-label="Store in" className="inline-flex rounded-md bg-muted p-0.5">
                  {(["correspondence", "investigations"] as const).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      role="radio"
                      aria-checked={values.store_in === opt}
                      disabled={!editable}
                      onClick={() => values.store_in !== opt && onEdit({ field: "store_in", value: opt })}
                      className={cn(
                        "rounded px-3 py-1 text-sm transition-colors disabled:cursor-not-allowed",
                        values.store_in === opt ? "bg-background font-medium shadow-sm ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {STORE_IN_LABEL[opt]}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {values.store_in_source ? STORE_IN_SOURCE_LABEL[values.store_in_source] : "Not set"}
                </p>
                {storeConflict && (
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-amber-700">
                    <AlertTriangle className="size-3" />
                    {storeConflict}
                  </p>
                )}
              </div>,
              { hint: null },
            )}

            {gpRequired
              ? row(
                  "practitioner",
                  <div className="space-y-1.5">
                    <SearchSelect
                      ariaLabel="User (GP)"
                      items={reference.practitioners.filter((p) => p.active || p.id === values.practitioner_id)}
                      value={gp}
                      onChange={(p) => onEdit({ field: "practitioner", practitionerId: p?.id ?? null })}
                      getLabel={gpName}
                      placeholder="Choose the practice GP"
                      emptyText="No practice GP found"
                      disabled={!editable}
                    />
                    {gp && !isEdited("practitioner", values, s) && conf.practitioner?.reasons[0]?.startsWith("author is a practice GP") && (
                      <p className="flex items-center gap-1.5 text-xs text-amber-700">
                        <AlertTriangle className="size-3" />
                        Not addressed to a GP – suggested because {gpName(gp)} wrote it. Please confirm.
                      </p>
                    )}
                    {!gp && editable && (
                      <p className="flex items-center gap-1.5 text-xs text-red-700">
                        <AlertTriangle className="size-3" />
                        {extractedGp
                          ? `“${extractedGp}” – ${conf.practitioner?.reasons[0] ?? "not matched"}. Choose the GP.`
                          : "No GP named in the document. Choose the GP."}
                      </p>
                    )}
                  </div>,
                )
              : row("practitioner", <p className="text-sm text-muted-foreground">Not required – Patient&apos;s File documents aren&apos;t sent to a GP.</p>, {
                  hint: null,
                  hideBadge: true,
                })}

            {row(
              "category",
              <SearchSelect
                ariaLabel="Category"
                items={reference.categories}
                value={category}
                onChange={(c) => c && onEdit({ field: "category", categoryId: c.id })}
                getLabel={(c) => c.name}
                renderItem={(c) => (
                  <span className="flex w-full items-baseline justify-between gap-3">
                    <span>{c.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {c.inbox_type === "doctor_inbox" ? "Doctor's Inbox" : "Patient's File"}
                    </span>
                  </span>
                )}
                placeholder="Choose a category"
                disabled={!editable}
              />,
            )}
          </div>
        )}
      </div>

      {hasFields && (
        <footer className="shrink-0 space-y-3 border-t bg-background px-5 py-4">
          {error && <p className="text-sm text-red-700">{error}</p>}
          {detail.status === "imported" ? (
            <p className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="size-4 text-emerald-600" />
              Imported to Best Practice{detail.externalRef ? ` · ${detail.externalRef}` : ""}
            </p>
          ) : editable ? (
            <>
              <p className={cn("text-xs", missing.length ? "text-red-700" : "text-muted-foreground")}>
                {missing.length ? `Still needed: ${missing.join(", ")}.` : "All fields complete."}
              </p>
              <div className="flex gap-2">
                {detail.status === "needs_review" && (
                  <Button variant="outline" className="flex-1" disabled={!!missing.length || !!busy} onClick={onApprove}>
                    {busy === "approve" ? <Loader2 className="animate-spin" /> : null}
                    Approve <Kbd>↵</Kbd>
                  </Button>
                )}
                <Button className="flex-1" disabled={!!missing.length || !!busy} onClick={onImport}>
                  {busy === "import" ? <Loader2 className="animate-spin" /> : null}
                  Import <span className="ml-1 opacity-70">⌘↵</span>
                </Button>
              </div>
            </>
          ) : null}
        </footer>
      )}

      {canChange && (
        <div className="flex shrink-0 items-center gap-1 border-t px-3 py-2">
          <span title={!isPdf ? "Split and merge are available for PDFs only" : (detail.pageCount ?? 0) < 2 ? "Only one page" : undefined}>
            <Button variant="ghost" size="xs" disabled={!canSplit || !!busy} onClick={() => setSplitting(true)}>
              <Scissors />
              Split
            </Button>
          </span>
          <Button variant="ghost" size="xs" disabled={!!busy} onClick={onDelete} className="text-red-700 hover:text-red-800">
            {busy === "delete" ? <Loader2 className="animate-spin" /> : <Trash2 />}
            Delete
          </Button>
          {canSplit && <SplitDialog open={splitting} onOpenChange={setSplitting} pageCount={detail.pageCount!} onSplit={onSplit} />}
        </div>
      )}
    </aside>
  );
}

function FieldRow({
  label,
  active,
  onActivate,
  badge,
  hint,
  children,
}: {
  label: string;
  active: boolean;
  onActivate: () => void;
  badge: ReactNode;
  hint: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      onFocusCapture={onActivate}
      onPointerDown={onActivate}
      className={cn("border-l-2 px-5 py-4 transition-colors", active ? "border-l-amber-500 bg-amber-50/30" : "border-l-transparent")}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{label}</h3>
        {badge}
      </div>
      {children}
      {hint && <div className="mt-1.5">{hint}</div>}
    </section>
  );
}

function AiSuggested({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      <Sparkles className="size-3" />
      AI suggested: <span className="text-foreground/80">{text}</span>
    </p>
  );
}

function display(field: FieldKey, v: FilingValues, ref: Reference): string {
  switch (field) {
    case "patient": {
      const p = ref.patients.find((x) => x.id === v.patient_id);
      return p ? patientName(p) : "none (not matched)";
    }
    case "report_date":
      return formatAuDate(v.report_date) || "none";
    case "subject":
      return v.subject || "none";
    case "contact": {
      const c = ref.contacts.find((x) => x.id === v.contact_id);
      return c ? contactLabel(c) : v.contact_free_text || "none";
    }
    case "inbox_type":
      return v.inbox_type ? INBOX_TYPE_LABEL[v.inbox_type] : "none";
    case "store_in":
      return v.store_in ? STORE_IN_LABEL[v.store_in] : "none";
    case "practitioner": {
      const p = ref.practitioners.find((x) => x.id === v.practitioner_id);
      return p ? gpName(p) : "none (not matched)";
    }
    case "category":
      return ref.categories.find((x) => x.id === v.category_id)?.name ?? "none";
  }
}

/** Text input that saves on blur or Enter (if changed). Remount with a key to reset. */
function TextInput({
  value,
  onSave,
  disabled,
  placeholder,
  ariaLabel,
  prefix,
}: {
  value: string;
  onSave: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel: string;
  prefix?: string;
}) {
  const [draft, setDraft] = useState(value);
  const commit = () => {
    if (draft.trim() !== value.trim()) onSave(draft.trim());
  };
  return (
    <div className="flex items-center gap-2">
      {prefix && <span className="shrink-0 text-xs text-muted-foreground">{prefix}</span>}
      <Input
        value={draft}
        aria-label={ariaLabel}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
          if (e.key === "Escape") {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** DD/MM/YYYY input; saves ISO on blur/Enter when valid. */
function DateInput({ value, onSave, disabled }: { value: string | null; onSave: (iso: string | null) => void; disabled?: boolean }) {
  const shown = formatAuDate(value);
  const [draft, setDraft] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  const commit = () => {
    const trimmed = draft.trim();
    if (trimmed === shown) return setInvalid(false);
    const iso = trimmed ? parseAuDate(trimmed) : null;
    if (trimmed && !iso) return setInvalid(true);
    setInvalid(false);
    onSave(iso);
  };
  return (
    <div>
      <Input
        value={draft}
        aria-label="Date of report"
        aria-invalid={invalid || undefined}
        placeholder="DD/MM/YYYY"
        inputMode="numeric"
        disabled={disabled}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className="tabular-nums"
      />
      {invalid && <p className="mt-1 text-xs text-red-700">Enter a real date as DD/MM/YYYY.</p>}
    </div>
  );
}

function StatusMessage({
  detail,
  onProcess,
  onRestore,
  busy,
}: {
  detail: ReviewDetail;
  onProcess: () => void;
  onRestore: () => void;
  busy: boolean;
}) {
  if (detail.deletedAt) {
    return (
      <div className="space-y-4 px-5 py-8">
        <p className="text-sm text-muted-foreground">
          This document is in the recycle bin. Nothing is ever permanently deleted – restore it to review it again.
        </p>
        <Button variant="outline" onClick={onRestore} disabled={busy}>
          <Undo2 />
          Restore
        </Button>
      </div>
    );
  }
  if (detail.status === "failed") {
    return (
      <div className="space-y-4 px-5 py-8">
        <div className="rounded-md bg-red-50 px-3 py-2.5 text-sm text-red-800 ring-1 ring-red-600/20 ring-inset">
          <p className="font-medium">Samantha couldn&apos;t read this document</p>
          <p className="mt-1">{detail.errorMessage ?? "Unknown error."}</p>
        </div>
        <Button onClick={onProcess} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <RotateCw />}
          Retry
        </Button>
      </div>
    );
  }
  // uploaded / processing
  return (
    <div className="space-y-4 px-5 py-8">
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {detail.status === "processing" ? "Samantha is reading this document…" : "Waiting to be read."}
      </p>
      {detail.status === "uploaded" && (
        <Button variant="outline" onClick={onProcess} disabled={busy}>
          Read now
        </Button>
      )}
    </div>
  );
}
