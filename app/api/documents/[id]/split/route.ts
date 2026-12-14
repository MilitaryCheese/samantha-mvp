import { NextResponse } from "next/server";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { MIME } from "@/lib/documents/file-types";
import { baseName, CHANGEABLE, createDerivedPdf, downloadOriginal } from "@/lib/documents/derive";
import { jsonError } from "@/lib/review/server";

const body = z.object({
  // 1-based inclusive page ranges, e.g. [[1,2],[3,3]]
  ranges: z.array(z.tuple([z.number().int().min(1), z.number().int().min(1)])).min(2).max(50),
});

/** Split a PDF into new documents by page range. Original → recycle bin; new ones are re-read. */
export async function POST(request: Request, ctx: RouteContext<"/api/documents/[id]/split">) {
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError("Invalid document id.", 400);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("Give at least two page ranges.", 400);

  const supabase = await createClient();
  const { data: doc } = await supabase
    .from("documents")
    .select("id, status, deleted_at, mime_type, storage_path, original_filename, batch_id")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return jsonError("Document not found.", 404);
  if (doc.mime_type !== MIME.pdf) return jsonError("Split is available for PDFs only.", 400);
  if (doc.deleted_at || !CHANGEABLE.includes(doc.status)) return jsonError("This document can't be split.", 409);

  try {
    const source = await PDFDocument.load(await downloadOriginal(supabase, doc.storage_path), { ignoreEncryption: true });
    const total = source.getPageCount();
    const used = new Set<number>();
    for (const [from, to] of parsed.data.ranges) {
      if (from > to || to > total) return jsonError(`Pages ${from}–${to} aren't in this ${total}-page document.`, 400);
      for (let p = from; p <= to; p++) {
        if (used.has(p)) return jsonError(`Page ${p} is in more than one range.`, 400);
        used.add(p);
      }
    }

    const ids: string[] = [];
    for (const [from, to] of parsed.data.ranges) {
      const out = await PDFDocument.create();
      const pages = await out.copyPages(source, Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i));
      pages.forEach((p) => out.addPage(p));
      const label = from === to ? `page ${from}` : `pages ${from}-${to}`;
      ids.push(
        await createDerivedPdf(supabase, {
          clinicId: user.clinicId,
          bytes: await out.save(),
          filename: `${baseName(doc.original_filename)} (${label}).pdf`,
          batchId: doc.batch_id,
          parents: [doc.id],
        }),
      );
    }

    await supabase.from("documents").update({ deleted_at: new Date().toISOString() }).eq("id", id);
    return NextResponse.json({ documentIds: ids }, { status: 201 });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Split failed.", 500);
  }
}
