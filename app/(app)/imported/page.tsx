import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { Pill } from "@/components/review/bits";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatAuDate } from "@/lib/dates";
import { FIELD_LABEL } from "@/lib/review/fields";
import { INBOX_TYPE_LABEL, STORE_IN_LABEL } from "@/lib/rules/routing";
import type { FieldKey } from "@/lib/rules/confidence";
import type { BpImportPayload, NewPatient } from "@/lib/pms/adapter";

export const metadata: Metadata = { title: "Imported" };

type ImportRow = {
  id: string;
  document_id: string | null;
  action: "import_document" | "add_patient";
  adapter: string;
  payload: unknown;
  status: string;
  external_ref: string | null;
  created_at: string;
  document: { original_filename: string; reviewed_by: string | null } | null;
};

const time = new Intl.DateTimeFormat("en-AU", {
  timeZone: "Australia/Sydney",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** Oversight: what was sent to Best Practice, where it was filed, by whom, and what was overridden. */
export default async function ImportedPage() {
  await getCurrentUser();
  const supabase = await createClient();
  const { data } = await supabase
    .from("imports")
    .select("id, document_id, action, adapter, payload, status, external_ref, created_at, document:documents(original_filename, reviewed_by)")
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = (data ?? []) as unknown as ImportRow[];

  if (!rows.length) {
    return (
      <EmptyState
        title="Nothing imported yet"
        description="Every document Samantha sends to Best Practice is logged here, with exactly what was sent."
        action={
          <Link href="/review" className={buttonVariants()}>
            Go to review
          </Link>
        }
      />
    );
  }

  const docIds = [...new Set(rows.map((r) => r.document_id).filter((id): id is string => Boolean(id)))];
  const [{ data: overrides }, { data: profiles }] = await Promise.all([
    supabase.from("field_overrides").select("document_id, field, created_at").in("document_id", docIds),
    supabase.from("profiles").select("id, full_name"),
  ]);
  const names = new Map((profiles ?? []).map((p) => [p.id, p.full_name as string]));
  const overriddenByDoc = new Map<string, Set<string>>();
  for (const o of overrides ?? []) {
    const set = overriddenByDoc.get(o.document_id) ?? new Set<string>();
    set.add(FIELD_LABEL[o.field as FieldKey] ?? o.field);
    overriddenByDoc.set(o.document_id, set);
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-6 py-8">
      <header className="mb-6">
        <h1 className="text-xl font-semibold tracking-tight">Imported</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Everything sent to Best Practice, newest first. Expand a row to see the exact payload.
        </p>
      </header>

      <ul className="divide-y rounded-lg border">
        {rows.map((r) => {
          const by = r.document?.reviewed_by ? names.get(r.document.reviewed_by) : null;
          const overridden = r.document_id ? [...(overriddenByDoc.get(r.document_id) ?? [])] : [];
          return (
            <li key={r.id}>
              <details className="group">
                <summary className="grid cursor-pointer list-none grid-cols-[150px_minmax(0,1fr)_minmax(0,1.1fr)_180px] items-start gap-4 px-4 py-3.5 hover:bg-muted/40 [&::-webkit-details-marker]:hidden">
                  <span className="text-xs text-muted-foreground tabular-nums">{time.format(new Date(r.created_at))}</span>
                  {r.action === "import_document" ? (
                    <DocumentSummary payload={r.payload as BpImportPayload} filename={r.document?.original_filename} />
                  ) : (
                    <PatientSummary payload={r.payload as NewPatient & { external_id: string }} filename={r.document?.original_filename} />
                  )}
                  <span className="text-sm">
                    {r.action === "import_document" ? (
                      <FiledTo payload={r.payload as BpImportPayload} />
                    ) : (
                      <span className="text-muted-foreground">Added to the patient list</span>
                    )}
                    {overridden.length > 0 && (
                      <span className="mt-1 block text-xs text-muted-foreground">Overridden: {overridden.join(", ")}</span>
                    )}
                  </span>
                  <span className="flex flex-col items-end gap-1 text-right">
                    <Pill tone={r.status === "success" ? "success" : "danger"}>{r.action === "add_patient" ? "New patient" : "Imported"}</Pill>
                    <span className="font-mono text-[0.6875rem] text-muted-foreground">{r.external_ref}</span>
                    {by ? (
                      <span className="text-xs text-muted-foreground">by {by}</span>
                    ) : r.action === "import_document" ? (
                      <span className="text-xs text-muted-foreground">Auto-imported</span>
                    ) : null}
                  </span>
                </summary>
                <div className="border-t bg-muted/30 px-4 py-3">
                  <p className="mb-2 text-xs text-muted-foreground">
                    Payload sent to <span className="font-mono">{r.adapter}</span>
                    {r.document_id && (
                      <>
                        {" · "}
                        <Link href={`/review?tab=imported&doc=${r.document_id}`} className="underline underline-offset-2 hover:text-foreground">
                          open document
                        </Link>
                      </>
                    )}
                  </p>
                  <pre className="overflow-x-auto rounded-md bg-background p-3 font-mono text-xs leading-relaxed ring-1 ring-foreground/10">
                    {JSON.stringify(r.payload, null, 2)}
                  </pre>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function DocumentSummary({ payload: p, filename }: { payload: BpImportPayload; filename?: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate text-sm font-medium">{p.patient.name}</span>
      <span className="block truncate text-xs text-muted-foreground">
        {p.subject} · {formatAuDate(p.date_of_report)}
      </span>
      {filename && <span className="block truncate text-xs text-muted-foreground">{filename}</span>}
    </span>
  );
}

function PatientSummary({ payload: p, filename }: { payload: NewPatient & { external_id: string }; filename?: string }) {
  return (
    <span className="min-w-0">
      <span className="block truncate text-sm font-medium">{[p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ")}</span>
      <span className="block truncate text-xs text-muted-foreground">
        DOB {formatAuDate(p.dob)} · {p.external_id}
      </span>
      {filename && <span className="block truncate text-xs text-muted-foreground">{filename}</span>}
    </span>
  );
}

function FiledTo({ payload: p }: { payload: BpImportPayload }) {
  return (
    <>
      <span className="block">{p.category}</span>
      <span className="block text-xs text-muted-foreground">
        {INBOX_TYPE_LABEL[p.inbox_type]} · {STORE_IN_LABEL[p.store_in]}
        {p.user ? ` · ${p.user.name}` : ""}
      </span>
      <span className="block text-xs text-muted-foreground">From {p.contact_of_source.name}</span>
    </>
  );
}
