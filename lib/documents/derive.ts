import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MIME, safeStorageName } from "./file-types";

/**
 * Stores a new PDF made by split/merge and registers it as a document to be re-read.
 * Lineage goes in parent_document_ids; originals are soft-deleted by the caller.
 */
export async function createDerivedPdf(
  supabase: SupabaseClient,
  input: { clinicId: string; bytes: Uint8Array; filename: string; batchId: string | null; parents: string[] },
): Promise<string> {
  const id = randomUUID();
  const storagePath = `${input.clinicId}/${id}/${safeStorageName(input.filename)}`;
  const { error: uploadError } = await supabase.storage
    .from("documents")
    .upload(storagePath, input.bytes, { contentType: MIME.pdf, upsert: false });
  if (uploadError) throw new Error(`Couldn't store the new PDF: ${uploadError.message}`);

  const { error } = await supabase.from("documents").insert({
    id,
    batch_id: input.batchId,
    storage_path: storagePath,
    original_filename: input.filename,
    mime_type: MIME.pdf,
    sha256: createHash("sha256").update(input.bytes).digest("hex"),
    status: "uploaded",
    parent_document_ids: input.parents,
  });
  if (error) throw new Error(`Couldn't register the new document: ${error.message}`);
  return id;
}

export async function downloadOriginal(supabase: SupabaseClient, storagePath: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from("documents").download(storagePath);
  if (error || !data) throw new Error("Couldn't read the original file.");
  return new Uint8Array(await data.arrayBuffer());
}

export const baseName = (filename: string) => filename.replace(/\.[^.]+$/, "");

/** Statuses that can still be changed (imported documents are already in the PMS). */
export const CHANGEABLE = ["uploaded", "needs_review", "ready", "failed"];
