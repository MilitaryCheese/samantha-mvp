import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isFutureIso, parseIsoDate } from "@/lib/dates";
import { applyCategory, type FilingValues } from "@/lib/review/fields";
import { EDITABLE_STATUSES, jsonError, loadEditableDoc, logOverride } from "@/lib/review/server";
import type { FieldKey } from "@/lib/rules/confidence";
import type { InboxType, StoreIn } from "@/lib/rules/routing";

const uuidOrNull = z.uuid().nullable();
const body = z.discriminatedUnion("field", [
  z.object({ field: z.literal("patient"), patientId: uuidOrNull }),
  z.object({ field: z.literal("report_date"), value: z.string().nullable() }),
  z.object({ field: z.literal("subject"), value: z.string().max(200) }),
  z.object({ field: z.literal("contact"), contactId: uuidOrNull, freeText: z.string().max(200).nullable() }),
  z.object({ field: z.literal("category"), categoryId: z.uuid() }),
  z.object({ field: z.literal("store_in"), value: z.enum(["correspondence", "investigations"]) }),
  z.object({ field: z.literal("practitioner"), practitionerId: uuidOrNull }),
]);

/** Edit one filing field. Logs a field_overrides row when it differs from the AI suggestion. */
export async function PATCH(request: Request, ctx: RouteContext<"/api/documents/[id]">) {
  await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError("Invalid document id.", 400);
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError("Invalid edit.", 400);
  const edit = parsed.data;

  const supabase = await createClient();
  const doc = await loadEditableDoc(supabase, id);
  if (!doc) return jsonError("Document not found.", 404);
  if (doc.deleted_at || !EDITABLE_STATUSES.has(doc.status)) return jsonError("This document can't be edited.", 409);

  let next: FilingValues = { ...doc.values };
  let field: FieldKey;
  switch (edit.field) {
    case "patient":
      field = "patient";
      next.patient_id = edit.patientId;
      break;
    case "report_date": {
      field = "report_date";
      const iso = edit.value ? parseIsoDate(edit.value) : null;
      if (edit.value && !iso) return jsonError("Enter a real date (DD/MM/YYYY).", 400);
      if (iso && isFutureIso(iso)) return jsonError("Date of report can't be in the future.", 400);
      next.report_date = iso;
      break;
    }
    case "subject":
      field = "subject";
      next.subject = edit.value.trim() || null;
      break;
    case "contact":
      field = "contact";
      next.contact_id = edit.contactId;
      next.contact_free_text = edit.contactId ? null : edit.freeText?.trim() || null;
      break;
    case "category": {
      field = "category";
      const { data: cat } = await supabase
        .from("categories")
        .select("id, inbox_type, default_store_in")
        .eq("id", edit.categoryId)
        .maybeSingle();
      if (!cat) return jsonError("Unknown category.", 400);
      next = applyCategory(next, cat as { id: string; inbox_type: InboxType; default_store_in: StoreIn }, doc.batchDefault);
      break;
    }
    case "store_in":
      field = "store_in";
      next.store_in = edit.value;
      next.store_in_source = "manual";
      break;
    case "practitioner":
      field = "practitioner";
      next.practitioner_id = edit.practitionerId;
      break;
  }

  const { error } = await supabase.from("documents").update(next).eq("id", id);
  if (error) return jsonError(`Couldn't save: ${error.message}`, 500);
  await logOverride(supabase, doc, field, next);
  return NextResponse.json({ values: next });
}
