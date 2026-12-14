import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { jsonError, loadEditableDoc } from "@/lib/review/server";
import { ImportBlocked, importDocumentNow } from "@/lib/review/import";

/** needs_review | ready → imported, via the PMS adapter. */
export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/import">) {
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError("Invalid document id.", 400);

  const supabase = await createClient();
  const doc = await loadEditableDoc(supabase, id);
  if (!doc) return jsonError("Document not found.", 404);
  try {
    const { externalRef } = await importDocumentNow(supabase, doc, user.id);
    return NextResponse.json({ status: "imported", externalRef });
  } catch (error) {
    if (error instanceof ImportBlocked) return jsonError(error.message, error.httpStatus);
    throw error;
  }
}
