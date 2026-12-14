import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { missingForFiling } from "@/lib/review/fields";
import { jsonError, loadEditableDoc } from "@/lib/review/server";

/** needs_review → ready. Blocked until every required field is filled (GP only for Doctor's Inbox). */
export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/approve">) {
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError("Invalid document id.", 400);

  const supabase = await createClient();
  const doc = await loadEditableDoc(supabase, id);
  if (!doc) return jsonError("Document not found.", 404);
  if (doc.deleted_at || doc.status !== "needs_review") return jsonError("Only documents in Needs review can be approved.", 409);
  const missing = missingForFiling(doc.values);
  if (missing.length) return jsonError(`Still needed: ${missing.join(", ")}.`, 422);

  const { error } = await supabase
    .from("documents")
    .update({ status: "ready", reviewed_by: user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return jsonError(`Couldn't approve: ${error.message}`, 500);
  return NextResponse.json({ status: "ready" });
}
