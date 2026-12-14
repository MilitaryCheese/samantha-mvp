import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import {
  ACCEPTED_MIME_TYPES,
  MAX_FILE_BYTES,
  MAX_FILES_PER_BATCH,
  REJECTED_TYPE_MESSAGE,
  safeStorageName,
} from "@/lib/documents/file-types";

const bodySchema = z.object({
  defaultStoreIn: z.enum(["correspondence", "investigations"]).nullable(),
  files: z
    .array(
      z.object({
        clientId: z.string().min(1).max(100),
        name: z.string().min(1).max(255),
        size: z.number().int().positive().max(MAX_FILE_BYTES, "File is larger than 25 MB."),
        mimeType: z.enum(ACCEPTED_MIME_TYPES as [string, ...string[]], { message: REJECTED_TYPE_MESSAGE }),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(1)
    .max(MAX_FILES_PER_BATCH),
});

export type UploadRegistration = {
  batchId: string;
  files: {
    clientId: string;
    documentId: string;
    path: string;
    token: string;
    duplicateOf: string | null;
  }[];
};

/**
 * Registers a batch: creates upload_batches + documents rows and returns a
 * signed upload URL per file. The browser then uploads straight to storage.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Invalid request." }, { status: 400 });
  }
  const { defaultStoreIn, files } = parsed.data;
  const supabase = await createClient();

  const { data: batch, error: batchError } = await supabase
    .from("upload_batches")
    .insert({ default_store_in: defaultStoreIn })
    .select("id")
    .single();
  if (batchError) return NextResponse.json({ error: batchError.message }, { status: 500 });

  // Same file uploaded before (not in recycle bin)? Flag it, don't block.
  const { data: existing } = await supabase
    .from("documents")
    .select("sha256, original_filename")
    .in("sha256", files.map((f) => f.sha256))
    .is("deleted_at", null);
  const duplicates = new Map((existing ?? []).map((d) => [d.sha256 as string, d.original_filename as string]));

  const rows = files.map((f) => {
    const id = crypto.randomUUID();
    return {
      clientId: f.clientId,
      row: {
        id,
        batch_id: batch.id,
        storage_path: `${user.clinicId}/${id}/${safeStorageName(f.name)}`,
        original_filename: f.name,
        mime_type: f.mimeType,
        sha256: f.sha256,
        status: "uploaded",
      },
    };
  });

  const { error: insertError } = await supabase.from("documents").insert(rows.map((r) => r.row));
  if (insertError) return NextResponse.json({ error: insertError.message }, { status: 500 });

  const result: UploadRegistration = { batchId: batch.id, files: [] };
  for (const { clientId, row } of rows) {
    const { data: signed, error } = await supabase.storage.from("documents").createSignedUploadUrl(row.storage_path);
    if (error || !signed) {
      await supabase.from("documents").update({ status: "failed", error_message: "Couldn't prepare the upload." }).eq("id", row.id);
      continue;
    }
    result.files.push({
      clientId,
      documentId: row.id,
      path: signed.path,
      token: signed.token,
      duplicateOf: duplicates.get(row.sha256) ?? null,
    });
  }

  return NextResponse.json(result);
}
