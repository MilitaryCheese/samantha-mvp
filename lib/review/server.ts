import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { FieldKey } from "@/lib/rules/confidence";
import type { StoreIn } from "@/lib/rules/routing";
import { fieldValue, pickFiling, type FilingValues } from "./fields";

export type EditableDoc = {
  id: string;
  status: string;
  deleted_at: string | null;
  storage_path: string;
  original_filename: string;
  mime_type: string;
  values: FilingValues;
  suggested: FilingValues | null;
  batchDefault: StoreIn | null;
};

export const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Loads a document with its AI suggestion; null if not visible (RLS) or missing. */
export async function loadEditableDoc(supabase: SupabaseClient, id: string): Promise<EditableDoc | null> {
  const { data: doc } = await supabase
    .from("documents")
    .select("*, upload_batches(default_store_in)")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return null;
  const { data: extraction } = await supabase
    .from("extractions")
    .select("suggested")
    .eq("document_id", id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const batch = doc.upload_batches as { default_store_in: StoreIn | null } | null;
  return {
    id: doc.id,
    status: doc.status,
    deleted_at: doc.deleted_at,
    storage_path: doc.storage_path,
    original_filename: doc.original_filename,
    mime_type: doc.mime_type,
    values: pickFiling(doc),
    suggested: extraction?.suggested ? pickFiling(extraction.suggested) : null,
    batchDefault: batch?.default_store_in ?? null,
  };
}

/** Writes a field_overrides row when the final value differs from what the AI suggested. */
export async function logOverride(supabase: SupabaseClient, doc: EditableDoc, field: FieldKey, next: FilingValues) {
  if (!doc.suggested) return;
  const ai = fieldValue(field, doc.suggested);
  const final = fieldValue(field, next);
  if (JSON.stringify(ai) === JSON.stringify(final)) return;
  const { error } = await supabase
    .from("field_overrides")
    .insert({ document_id: doc.id, field, ai_value: ai ?? null, final_value: final ?? null });
  if (error) console.error("field_overrides insert failed", error.message);
}

export const EDITABLE_STATUSES = new Set(["needs_review", "ready"]);
