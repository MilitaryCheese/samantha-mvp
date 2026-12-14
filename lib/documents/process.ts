import "server-only";
import { randomUUID } from "node:crypto";
import mammoth from "mammoth";
import { PDFDocument } from "pdf-lib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractDocument, RateLimitError, type ExtractionInput } from "@/lib/ai/gemini";
import { isFutureIso, parseIsoDate } from "@/lib/dates";
import { MIME } from "@/lib/documents/file-types";
import {
  NEW_PATIENT_CATEGORY,
  requiresPractitioner,
  resolveStoreIn,
  storeInConflict,
  type InboxType,
  type StoreIn,
  type StoreInSource,
} from "@/lib/rules/routing";
import { adjustConfidence } from "@/lib/rules/confidence";
import { createDocLogger } from "@/lib/log";
import { matchPatient, type PatientRecord } from "@/lib/matching/patient";
import { isPracticeGp, matchPractitioner, type PractitionerRecord } from "@/lib/matching/practitioner";
import { matchContact, type ContactRecord, type ContactStyle } from "@/lib/matching/contact";
import { highConfidenceCheck } from "@/lib/review/fields";
import { loadEditableDoc } from "@/lib/review/server";
import { ImportBlocked, importDocumentNow } from "@/lib/review/import";

/** Auto-import is off unless AUTO_IMPORT_ENABLED=true (docs/solution-design.md §10). */
const autoImportEnabled = () => process.env.AUTO_IMPORT_ENABLED === "true";

export type ProcessSummary = {
  id: string;
  status: "needs_review" | "imported" | "failed";
  category: string | null;
  subject: string | null;
  reportDate: string | null;
  patientName: string | null;
  patientMatch?: "matched" | "ambiguous" | "no_match";
  practitionerMatch?: "matched" | "ambiguous" | "no_match" | "not_required";
  /** Raw validated AI output, for inspection while testing. */
  extraction?: unknown;
  error?: string;
};

export class ProcessError extends Error {
  constructor(message: string, readonly httpStatus: number) {
    super(message);
  }
}

const NOT_PROCESSABLE = new Set(["ready", "imported"]);

/**
 * Runs extraction for one document: uploaded/failed/needs_review → processing → needs_review | failed.
 * Uses the caller's Supabase client, so RLS applies throughout.
 * Throws RateLimitError (caller returns 429 so the client retries) and ProcessError.
 */
export async function processDocument(supabase: SupabaseClient, documentId: string): Promise<ProcessSummary> {
  const log = createDocLogger(documentId);
  const { data: doc, error: docError } = await supabase
    .from("documents")
    .select("id, status, storage_path, mime_type, store_in, store_in_source, deleted_at, upload_batches(default_store_in)")
    .eq("id", documentId)
    .maybeSingle();

  if (docError) throw new ProcessError(docError.message, 500);
  if (!doc) throw new ProcessError("Document not found.", 404);
  if (doc.deleted_at) throw new ProcessError("Document is in the recycle bin.", 409);
  if (NOT_PROCESSABLE.has(doc.status)) {
    throw new ProcessError("Document has already been approved or imported.", 409);
  }

  await setStatus(supabase, documentId, { status: "processing", error_message: null });

  try {
    // 1. Load the original file
    const { data: blob, error: downloadError } = await supabase.storage.from("documents").download(doc.storage_path);
    if (downloadError || !blob) {
      throw new Error("The uploaded file couldn't be found. Delete this document and upload it again.");
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());

    // 2. Prepare model input by type
    const { input, pageCount } = await prepareInput(doc.mime_type, bytes);

    // 3. Categories (routing is data)
    const { data: categories, error: catError } = await supabase
      .from("categories")
      .select("id, name, inbox_type, default_store_in")
      .order("sort_order");
    if (catError || !categories?.length) throw new Error("Couldn't load categories.");

    // 4. Extract
    const extractionId = randomUUID();
    const result = await extractDocument(
      input,
      categories.map((c) => c.name),
    );

    log("extract", `${result.model}, prompt ${result.promptVersion}, ${result.latencyMs} ms → category "${result.fields.category.value}"`);

    if (process.env.NODE_ENV !== "production") {
      console.log(JSON.stringify(result.fields, null, 2));
    }

    const f = result.fields;

    // 6. Routing: category → inbox type, Store In precedence
    const category = categories.find((c) => c.name.toLowerCase() === f.category.value?.toLowerCase()) ?? null;
    const inboxType = (category?.inbox_type as InboxType | undefined) ?? null;
    const batch = doc.upload_batches as unknown as { default_store_in: StoreIn | null } | null;
    const storeIn = resolveStoreIn({
      current: doc.store_in as StoreIn | null,
      currentSource: doc.store_in_source as StoreInSource | null,
      batchDefault: batch?.default_store_in ?? null,
      categoryDefault: (category?.default_store_in as StoreIn | undefined) ?? null,
    });
    log(
      "routing",
      category
        ? `Category "${category.name}" → inbox_type ${inboxType}, store_in ${storeIn.storeIn} (source: ${storeIn.source}${storeIn.source !== "category" ? `, category default ${category.default_store_in}` : ""})`
        : `Category "${f.category.value}" not in list → no routing`,
    );
    const conflict = storeInConflict({
      categoryName: category?.name ?? null,
      categoryDefault: (category?.default_store_in as StoreIn | undefined) ?? null,
      storeIn: storeIn.storeIn,
      source: storeIn.source,
    });
    if (conflict) log("routing", `Warning → ${conflict}`);

    // 7. Matching against reference data (mirrors the PMS)
    const [patientsRes, practitionersRes, contactsRes] = await Promise.all([
      supabase.from("patients").select("id, first_name, middle_name, last_name, dob, medicare_number"),
      supabase.from("practitioners").select("id, title, first_name, last_name, active"),
      supabase.from("contacts").select("id, name, organisation"),
    ]);
    if (patientsRes.error || practitionersRes.error || contactsRes.error) throw new Error("Couldn't load reference data.");

    const isNewPatientForm = category?.name === NEW_PATIENT_CATEGORY;
    const patient = matchPatient(
      {
        givenNames: f.patient.given_names.value,
        familyName: f.patient.family_name.value,
        dob: f.patient.dob.value,
        medicareNumber: f.patient.medicare_number.value,
      },
      patientsRes.data as PatientRecord[],
      log,
    );
    if (isNewPatientForm && patient.status === "no_match") {
      log("patient", "New PT registration form → no match is expected: \"New patient – not yet registered\"");
    }

    const practitioner = matchPractitioner(
      f.addressed_gp.name.value,
      requiresPractitioner(inboxType),
      practitionersRes.data as PractitionerRecord[],
      log,
      f.source.author_name.value,
    );

    const contactStyle: ContactStyle =
      category?.default_store_in === "investigations"
        ? "investigation"
        : practitioner.fromAuthor || isPracticeGp(f.source.author_name.value, practitionersRes.data as PractitionerRecord[])
          ? "practice_gp"
          : "letter";
    const contact = matchContact(
      f.source.organisation.value,
      f.source.author_name.value,
      contactsRes.data as ContactRecord[],
      log,
      contactStyle,
    );

    const candidateRows = [
      ...patient.candidates.map((c) => ({ entity_type: "patient", entity_id: c.patient.id, score: round(c.score), reasons: c.reasons })),
      ...practitioner.candidates.map((c) => ({ entity_type: "practitioner", entity_id: c.practitioner.id, score: round(c.score), reasons: c.reasons })),
      ...contact.candidates.map((c) => ({ entity_type: "contact", entity_id: c.contact.id, score: round(c.score), reasons: c.reasons })),
    ].map((r) => ({ ...r, document_id: documentId, extraction_id: extractionId }));

    // 8. Confidence = model confidence adjusted by deterministic checks
    const confidence = adjustConfidence(
      {
        extraction: f,
        patientStatus: patient.status,
        isNewPatientForm,
        categoryFound: Boolean(category),
        practitionerStatus: practitioner.status,
        practitionerFromAuthor: practitioner.fromAuthor,
        contactMatched: Boolean(contact.contactId),
        storeInSource: storeIn.source,
      },
      log,
    );

    // 9. Final fields: prefill only where the match is confident
    const reportDate = parseIsoDate(f.report_date.value);
    const suggested = {
      patient_id: patient.status === "matched" ? patient.patientId : null,
      report_date: reportDate && !isFutureIso(reportDate) ? reportDate : null,
      subject: f.subject.value,
      contact_id: contact.contactId,
      contact_free_text: contact.contactId ? null : contact.freeText,
      category_id: category?.id ?? null,
      inbox_type: inboxType,
      store_in: storeIn.storeIn,
      store_in_source: storeIn.source,
      practitioner_id: practitioner.status === "matched" ? practitioner.practitionerId : null,
    };

    // 10. Store AI output (and what it suggested) separately from final fields
    const { error: extractionError } = await supabase.from("extractions").insert({
      id: extractionId,
      document_id: documentId,
      model: result.model,
      prompt_version: result.promptVersion,
      raw_json: result.raw,
      fields: result.fields,
      suggested,
      latency_ms: result.latencyMs,
    });
    if (extractionError) throw new Error(`Couldn't save extraction: ${extractionError.message}`);
    if (candidateRows.length) {
      const { error: candError } = await supabase.from("match_candidates").insert(candidateRows);
      if (candError) throw new Error(`Couldn't save match candidates: ${candError.message}`);
    }

    await setStatus(supabase, documentId, {
      status: "needs_review",
      error_message: null,
      page_count: pageCount,
      ...suggested,
      patient_match_status: patient.status,
      confidence,
    });

    // 11. Auto-import (behind a flag): only when nothing needs a human
    let finalStatus: ProcessSummary["status"] = "needs_review";
    if (autoImportEnabled()) {
      const check = highConfidenceCheck({
        values: suggested,
        suggested,
        confidence,
        patientMatch: patient.status,
        isNewPatientForm,
      });
      if (!check.ok) {
        log("import", `Auto-import skipped → ${check.reasons.join("; ")}`);
      } else {
        const editable = await loadEditableDoc(supabase, documentId);
        try {
          const { externalRef } = await importDocumentNow(supabase, editable!, null);
          finalStatus = "imported";
          log("import", `Auto-imported → ${externalRef}`);
        } catch (error) {
          log("import", `Auto-import failed → ${error instanceof ImportBlocked ? error.message : String(error)} (left in Needs review)`);
        }
      }
    }

    const patientName = [f.patient.given_names.value, f.patient.family_name.value].filter(Boolean).join(" ");
    return {
      id: documentId,
      status: finalStatus,
      category: category?.name ?? null,
      subject: f.subject.value,
      reportDate,
      patientName: patientName || null,
      patientMatch: patient.status,
      practitionerMatch: practitioner.status,
      extraction: result.fields,
    };
  } catch (error) {
    if (error instanceof RateLimitError) {
      // Put it back so a retry can pick it up; not a failure.
      await setStatus(supabase, documentId, { status: "uploaded", error_message: null });
      throw error;
    }
    const message = error instanceof Error ? error.message : "Processing failed.";
    await setStatus(supabase, documentId, { status: "failed", error_message: message });
    return { id: documentId, status: "failed", category: null, subject: null, reportDate: null, patientName: null, error: message };
  }
}

async function prepareInput(mimeType: string, bytes: Uint8Array): Promise<{ input: ExtractionInput; pageCount: number | null }> {
  switch (mimeType) {
    case MIME.pdf: {
      let pageCount: number | null = null;
      try {
        pageCount = (await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false })).getPageCount();
      } catch {
        // Unusual PDFs can still be read by the model; page count is optional.
      }
      return { input: { kind: "file", mimeType, base64: Buffer.from(bytes).toString("base64") }, pageCount };
    }
    case MIME.jpeg:
    case MIME.png:
      return { input: { kind: "file", mimeType, base64: Buffer.from(bytes).toString("base64") }, pageCount: 1 };
    case MIME.docx: {
      const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      if (!value.trim()) throw new Error("This Word document has no readable text.");
      return { input: { kind: "text", text: value }, pageCount: null };
    }
    default:
      throw new Error(`Unsupported file type: ${mimeType}`);
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;

async function setStatus(supabase: SupabaseClient, id: string, values: Record<string, unknown>) {
  const { error } = await supabase.from("documents").update(values).eq("id", id);
  if (error) throw new ProcessError(`Couldn't update document: ${error.message}`, 500);
}
