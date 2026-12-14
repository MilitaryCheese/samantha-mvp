import "server-only";
import mammoth from "mammoth";
import { PDFDocument } from "pdf-lib";
import type { SupabaseClient } from "@supabase/supabase-js";
import { extractDocument, RateLimitError, type ExtractionInput } from "@/lib/ai/gemini";
import { isFutureIso, parseIsoDate } from "@/lib/dates";
import { MIME } from "@/lib/documents/file-types";
import { resolveStoreIn, type InboxType, type StoreIn, type StoreInSource } from "@/lib/rules/routing";

export type ProcessSummary = {
  id: string;
  status: "needs_review" | "failed";
  category: string | null;
  subject: string | null;
  reportDate: string | null;
  patientName: string | null;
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
    const result = await extractDocument(
      input,
      categories.map((c) => c.name),
    );

    // 5. Store AI output separately from final fields
    const { error: extractionError } = await supabase.from("extractions").insert({
      document_id: documentId,
      model: result.model,
      prompt_version: result.promptVersion,
      raw_json: result.raw,
      fields: result.fields,
      latency_ms: result.latencyMs,
    });
    if (extractionError) throw new Error(`Couldn't save extraction: ${extractionError.message}`);

    if (process.env.NODE_ENV !== "production") {
      console.log(`\n[extraction] ${doc.storage_path} (${result.model}, prompt ${result.promptVersion}, ${result.latencyMs} ms)`);
      console.log(JSON.stringify(result.fields, null, 2));
    }

    // 6. Prefill final fields (matching of patient/GP/contact happens in Stage 3)
    const f = result.fields;
    const category = categories.find((c) => c.name.toLowerCase() === f.category.value?.toLowerCase()) ?? null;

    const reportDate = parseIsoDate(f.report_date.value);
    const batch = doc.upload_batches as unknown as { default_store_in: StoreIn | null } | null;
    const storeIn = resolveStoreIn({
      current: doc.store_in as StoreIn | null,
      currentSource: doc.store_in_source as StoreInSource | null,
      batchDefault: batch?.default_store_in ?? null,
      categoryDefault: (category?.default_store_in as StoreIn | undefined) ?? null,
    });

    const contactText = [f.source.organisation.value, f.source.author_name.value].filter(Boolean).join(" – ");

    await setStatus(supabase, documentId, {
      status: "needs_review",
      error_message: null,
      page_count: pageCount,
      report_date: reportDate && !isFutureIso(reportDate) ? reportDate : null,
      subject: f.subject.value,
      category_id: category?.id ?? null,
      inbox_type: (category?.inbox_type as InboxType | undefined) ?? null,
      store_in: storeIn.storeIn,
      store_in_source: storeIn.source,
      contact_free_text: contactText || null,
    });

    const patientName = [f.patient.given_names.value, f.patient.family_name.value].filter(Boolean).join(" ");
    return {
      id: documentId,
      status: "needs_review",
      category: category?.name ?? null,
      subject: f.subject.value,
      reportDate,
      patientName: patientName || null,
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

async function setStatus(supabase: SupabaseClient, id: string, values: Record<string, unknown>) {
  const { error } = await supabase.from("documents").update(values).eq("id", id);
  if (error) throw new ProcessError(`Couldn't update document: ${error.message}`, 500);
}
