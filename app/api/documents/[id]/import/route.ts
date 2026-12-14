import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { missingForFiling } from "@/lib/review/fields";
import { jsonError, loadEditableDoc } from "@/lib/review/server";
import { getPmsAdapter } from "@/lib/pms/mock-best-practice";
import type { BpImportPayload } from "@/lib/pms/adapter";
import { requiresPractitioner } from "@/lib/rules/routing";

const fullName = (p: { first_name: string; middle_name?: string | null; last_name: string }) =>
  [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ");

/** needs_review | ready → imported, via the PMS adapter. */
export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/import">) {
  const user = await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return jsonError("Invalid document id.", 400);

  const supabase = await createClient();
  const doc = await loadEditableDoc(supabase, id);
  if (!doc) return jsonError("Document not found.", 404);
  if (doc.deleted_at || !["needs_review", "ready"].includes(doc.status)) {
    return jsonError("Only documents in Needs review or Ready can be imported.", 409);
  }
  const v = doc.values;
  const missing = missingForFiling(v);
  if (missing.length) return jsonError(`Still needed: ${missing.join(", ")}.`, 422);
  const withGp = requiresPractitioner(v.inbox_type);

  const [patient, category, contact, gp] = await Promise.all([
    supabase.from("patients").select("external_id, first_name, middle_name, last_name, dob").eq("id", v.patient_id!).single(),
    supabase.from("categories").select("name").eq("id", v.category_id!).single(),
    v.contact_id ? supabase.from("contacts").select("name, organisation").eq("id", v.contact_id).single() : null,
    withGp ? supabase.from("practitioners").select("external_id, title, first_name, last_name").eq("id", v.practitioner_id!).single() : null,
  ]);
  if (!patient.data || !category.data || (contact && !contact.data) || (gp && !gp.data)) {
    return jsonError("Couldn't load the selected patient, category, contact or GP.", 500);
  }

  const payload: BpImportPayload = {
    patient: { external_id: patient.data.external_id, name: fullName(patient.data), dob: patient.data.dob },
    date_of_report: v.report_date!,
    subject: v.subject!.trim(),
    contact_of_source: contact?.data
      ? { contact_id: v.contact_id, name: [contact.data.name, contact.data.organisation].filter(Boolean).join(", ") }
      : { contact_id: null, name: v.contact_free_text!.trim() },
    inbox_type: v.inbox_type!,
    store_in: v.store_in!,
    user: gp?.data ? { external_id: gp.data.external_id, name: `${gp.data.title} ${gp.data.first_name} ${gp.data.last_name}` } : null,
    category: category.data.name,
    file: { storage_path: doc.storage_path, original_filename: doc.original_filename, mime_type: doc.mime_type },
  };

  let externalRef: string;
  try {
    ({ externalRef } = await getPmsAdapter(supabase).importDocument(id, payload));
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Import failed.", 502);
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from("documents")
    .update({
      status: "imported",
      imported_at: now,
      reviewed_by: user.id,
      reviewed_at: now,
      // patient_file documents are never routed to a GP
      ...(withGp ? {} : { practitioner_id: null }),
    })
    .eq("id", id);
  if (error) return jsonError(`Imported (${externalRef}) but couldn't update the document: ${error.message}`, 500);
  return NextResponse.json({ status: "imported", externalRef });
}
