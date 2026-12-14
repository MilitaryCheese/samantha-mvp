import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { MIME } from "@/lib/documents/file-types";
import { baseName, CHANGEABLE, createDerivedPdf, downloadOriginal } from "@/lib/documents/derive";
import { jsonError } from "@/lib/review/server";

const body = z.object({ ids: z.array(z.uuid()).min(2).max(20) });

/** Merge 2+ PDFs (in the given order) into one new document. Originals → recycle bin. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("Select at least two documents to merge.", 400);
  const ids = [...new Set(parsed.data.ids)];

  const supabase = await createClient();
  const { data: docs } = await supabase
    .from("documents")
    .select("id, status, deleted_at, mime_type, storage_path, original_filename, batch_id")
    .in("id", ids);
  if (!docs || docs.length !== ids.length) return jsonError("Some documents weren't found.", 404);
  const ordered = ids.map((id) => docs.find((d) => d.id === id)!);
  if (ordered.some((d) => d.mime_type !== MIME.pdf)) return jsonError("Merge is available for PDFs only.", 400);
  if (ordered.some((d) => d.deleted_at || !CHANGEABLE.includes(d.status))) {
    return jsonError("Imported or deleted documents can't be merged.", 409);
  }

  try {
    const out = await PDFDocument.create();
    for (const d of ordered) {
      const src = await PDFDocument.load(await downloadOriginal(supabase, d.storage_path), { ignoreEncryption: true });
      (await out.copyPages(src, src.getPageIndices())).forEach((p) => out.addPage(p));
    }
    const newId = await createDerivedPdf(supabase, {
      clinicId: user.clinicId,
      bytes: await out.save(),
      filename: `${baseName(ordered[0].original_filename)} (merged ${ordered.length}).pdf`,
      batchId: ordered[0].batch_id,
      parents: ordered.map((d) => d.id),
    });
    await supabase.from("documents").update({ deleted_at: new Date().toISOString() }).in("id", ids);
    return NextResponse.json({ documentId: newId }, { status: 201 });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Merge failed.", 500);
  }
}
