import "server-only";
import mammoth from "mammoth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MIME } from "@/lib/documents/file-types";
import type { DocumentConfidence } from "@/lib/rules/confidence";
import type { StoreIn } from "@/lib/rules/routing";
import { pickFiling } from "./fields";
import type { Candidate, DocStatus, QueueItem, QueueTab, Reference, ReviewDetail } from "./types";

const SIGNED_URL_SECONDS = 10 * 60;

type QueueRow = {
  id: string;
  original_filename: string;
  mime_type: string;
  status: DocStatus;
  deleted_at: string | null;
  created_at: string;
  patient_match_status: QueueItem["patientMatch"];
  confidence: DocumentConfidence | null;
  patient: { first_name: string; last_name: string } | null;
  category: { name: string } | null;
};

export function tabOf(row: { status: DocStatus; deleted_at: string | null }): QueueTab {
  if (row.deleted_at) return "recycle_bin";
  if (row.status === "uploaded" || row.status === "processing") return "needs_review";
  return row.status;
}

/** All documents, partitioned by tab (small volumes in the MVP). Oldest first. */
export async function loadQueue(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from("documents")
    .select(
      "id, original_filename, mime_type, status, deleted_at, created_at, patient_match_status, confidence, patient:patients!patient_id(first_name, last_name), category:categories(name)",
    )
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);

  const tabs: Record<QueueTab, QueueItem[]> = { needs_review: [], ready: [], imported: [], failed: [], recycle_bin: [] };
  for (const row of (data ?? []) as unknown as QueueRow[]) {
    tabs[tabOf(row)].push({
      id: row.id,
      filename: row.original_filename,
      mimeType: row.mime_type,
      status: row.status,
      patientName: row.patient ? `${row.patient.first_name} ${row.patient.last_name}` : null,
      patientMatch: row.patient_match_status,
      category: row.category?.name ?? null,
      band: row.confidence?.band ?? null,
      createdAt: row.created_at,
    });
  }
  // Imported: most recent first
  tabs.imported.reverse();
  return tabs;
}

export async function loadReference(supabase: SupabaseClient): Promise<Reference> {
  const [patients, practitioners, contacts, categories] = await Promise.all([
    supabase
      .from("patients")
      .select("id, external_id, first_name, middle_name, last_name, dob, sex, medicare_number, address")
      .order("last_name")
      .order("first_name"),
    supabase.from("practitioners").select("id, title, first_name, last_name, active").order("last_name"),
    supabase.from("contacts").select("id, name, organisation, type").order("name"),
    supabase.from("categories").select("id, name, inbox_type, default_store_in").order("sort_order"),
  ]);
  return {
    patients: patients.data ?? [],
    practitioners: practitioners.data ?? [],
    contacts: contacts.data ?? [],
    categories: (categories.data ?? []) as Reference["categories"],
  };
}

export async function loadDetail(supabase: SupabaseClient, id: string): Promise<ReviewDetail | null> {
  const { data: doc } = await supabase
    .from("documents")
    .select("*, upload_batches(default_store_in)")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return null;

  const [{ data: extraction }, { data: imp }, signed] = await Promise.all([
    supabase
      .from("extractions")
      .select("id, model, fields, suggested")
      .eq("document_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("imports")
      .select("external_ref")
      .eq("document_id", id)
      .eq("action", "import_document")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.storage.from("documents").createSignedUrl(doc.storage_path, SIGNED_URL_SECONDS),
  ]);

  const candidates: ReviewDetail["candidates"] = { patient: [], practitioner: [], contact: [] };
  if (extraction) {
    const { data: rows } = await supabase
      .from("match_candidates")
      .select("entity_type, entity_id, score, reasons")
      .eq("extraction_id", extraction.id)
      .order("score", { ascending: false });
    for (const r of rows ?? []) {
      const c: Candidate = { entityId: r.entity_id, score: Number(r.score), reasons: (r.reasons as string[]) ?? [] };
      candidates[r.entity_type as keyof typeof candidates]?.push(c);
    }
  }

  let docxHtml: string | null = null;
  if (doc.mime_type === MIME.docx) {
    const { data: blob } = await supabase.storage.from("documents").download(doc.storage_path);
    if (blob) {
      const { value } = await mammoth.convertToHtml({ buffer: Buffer.from(await blob.arrayBuffer()) });
      docxHtml = value;
    }
  }

  const batch = doc.upload_batches as { default_store_in: StoreIn | null } | null;
  return {
    id: doc.id,
    filename: doc.original_filename,
    mimeType: doc.mime_type,
    status: doc.status,
    errorMessage: doc.error_message,
    pageCount: doc.page_count,
    deletedAt: doc.deleted_at,
    importedAt: doc.imported_at,
    values: pickFiling(doc),
    suggested: extraction?.suggested ? pickFiling(extraction.suggested) : null,
    batchDefault: batch?.default_store_in ?? null,
    patientMatch: doc.patient_match_status,
    confidence: doc.confidence,
    extraction: extraction?.fields ?? null,
    model: extraction?.model ?? null,
    candidates,
    fileUrl: signed.data?.signedUrl ?? null,
    docxHtml,
    externalRef: imp?.external_ref ?? null,
  };
}
