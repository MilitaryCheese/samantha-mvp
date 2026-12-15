import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { CHANGEABLE } from "@/lib/documents/derive";
import { highConfidenceCheck } from "@/lib/review/fields";
import { ImportBlocked, importDocumentNow } from "@/lib/review/import";
import { jsonError, loadEditableDoc, logOverride } from "@/lib/review/server";
import { NEW_PATIENT_CATEGORY } from "@/lib/rules/routing";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve_high"), ids: z.array(z.uuid()).min(1).max(200) }),
  z.object({ action: z.literal("set_store_in"), ids: z.array(z.uuid()).min(1).max(200), storeIn: z.enum(["correspondence", "investigations"]) }),
  z.object({ action: z.literal("delete"), ids: z.array(z.uuid()).min(1).max(200) }),
  z.object({ action: z.literal("restore"), ids: z.array(z.uuid()).min(1).max(200) }),
  z.object({ action: z.literal("import_ready"), ids: z.array(z.uuid()).min(1).max(200) }),
]);

export type BulkResult = { done: string[]; skipped: { id: string; reason: string }[] };

/** Bulk actions from the queue. Each document is checked on its own; the rest still go through. */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid bulk action.", 400);
  const req = parsed.data;
  const supabase = await createClient();
  const result: BulkResult = { done: [], skipped: [] };
  const now = new Date().toISOString();

  if (req.action === "delete" || req.action === "restore") {
    const { data: docs } = await supabase.from("documents").select("id, status, deleted_at").in("id", req.ids);
    for (const d of docs ?? []) {
      if (req.action === "delete" && (d.deleted_at || !CHANGEABLE.includes(d.status))) {
        result.skipped.push({ id: d.id, reason: d.deleted_at ? "already deleted" : "already imported" });
      } else if (req.action === "restore" && !d.deleted_at) {
        result.skipped.push({ id: d.id, reason: "not in the recycle bin" });
      } else {
        result.done.push(d.id);
      }
    }
    if (result.done.length) {
      const { error } = await supabase
        .from("documents")
        .update({ deleted_at: req.action === "delete" ? now : null })
        .in("id", result.done);
      if (error) return jsonError(error.message, 500);
    }
    return NextResponse.json(result);
  }

  const { data: categories } = await supabase.from("categories").select("id, name");
  for (const id of req.ids) {
    const doc = await loadEditableDoc(supabase, id);
    if (!doc || doc.deleted_at) {
      result.skipped.push({ id, reason: "not found" });
      continue;
    }

    // Import approved documents, one at a time, through the same path as a single import.
    if (req.action === "import_ready") {
      if (doc.status !== "ready") {
        result.skipped.push({ id, reason: "not approved yet" });
        continue;
      }
      try {
        await importDocumentNow(supabase, doc, user.id);
        result.done.push(id);
      } catch (error) {
        result.skipped.push({ id, reason: error instanceof ImportBlocked ? error.message.replace(/\.$/, "") : "import failed" });
      }
      continue;
    }

    if (req.action === "set_store_in") {
      if (!["needs_review", "ready"].includes(doc.status)) {
        result.skipped.push({ id, reason: "can't be edited" });
        continue;
      }
      const next = { ...doc.values, store_in: req.storeIn, store_in_source: "manual" as const };
      const { error } = await supabase.from("documents").update({ store_in: req.storeIn, store_in_source: "manual" }).eq("id", id);
      if (error) result.skipped.push({ id, reason: error.message });
      else {
        await logOverride(supabase, doc, "store_in", next);
        result.done.push(id);
      }
      continue;
    }

    // approve_high
    if (doc.status !== "needs_review") {
      result.skipped.push({ id, reason: "not in Needs review" });
      continue;
    }
    const { data: extra } = await supabase.from("documents").select("confidence, patient_match_status").eq("id", id).single();
    const categoryName = categories?.find((c) => c.id === doc.values.category_id)?.name;
    const check = highConfidenceCheck({
      values: doc.values,
      suggested: doc.suggested,
      confidence: extra?.confidence ?? null,
      patientMatch: extra?.patient_match_status ?? null,
      isNewPatientForm: categoryName === NEW_PATIENT_CATEGORY,
    });
    if (!check.ok) {
      result.skipped.push({ id, reason: check.reasons[0] });
      continue;
    }
    const { error } = await supabase
      .from("documents")
      .update({ status: "ready", reviewed_by: user.id, reviewed_at: now })
      .eq("id", id);
    if (error) result.skipped.push({ id, reason: error.message });
    else result.done.push(id);
  }
  return NextResponse.json(result);
}
