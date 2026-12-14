import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getPmsAdapter } from "@/lib/pms/mock-best-practice";
import type { BpImportPayload } from "@/lib/pms/adapter";
import { requiresPractitioner } from "@/lib/rules/routing";
import { missingForFiling } from "./fields";
import type { EditableDoc } from "./server";

export class ImportBlocked extends Error {
  constructor(message: string, readonly httpStatus: number) {
    super(message);
  }
}

const fullName = (p: { first_name: string; middle_name?: string | null; last_name: string }) =>
  [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ");

/**
 * Sends a document to the PMS and marks it imported. reviewedBy = null means auto-import.
 * Throws ImportBlocked when the document isn't importable.
 */
export async function importDocumentNow(
  supabase: SupabaseClient,
  doc: EditableDoc,
  reviewedBy: string | null,
): Promise<{ externalRef: string }> {
  if (doc.deleted_at || !["needs_review", "ready"].includes(doc.status)) {
    throw new ImportBlocked("Only documents in Needs review or Ready can be imported.", 409);
  }
  const v = doc.values;
  const missing = missingForFiling(v);
  if (missing.length) throw new ImportBlocked(`Still needed: ${missing.join(", ")}.`, 422);
  const withGp = requiresPractitioner(v.inbox_type);

  const [patient, category, contact, gp] = await Promise.all([
    supabase.from("patients").select("external_id, first_name, middle_name, last_name, dob").eq("id", v.patient_id!).single(),
    supabase.from("categories").select("name").eq("id", v.category_id!).single(),
    v.contact_id ? supabase.from("contacts").select("name, organisation").eq("id", v.contact_id).single() : null,
    withGp ? supabase.from("practitioners").select("external_id, title, first_name, last_name").eq("id", v.practitioner_id!).single() : null,
  ]);
  if (!patient.data || !category.data || (contact && !contact.data) || (gp && !gp.data)) {
    throw new ImportBlocked("Couldn't load the selected patient, category, contact or GP.", 500);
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

  // Claim the document first (atomic status check), so a double click can't import it twice.
  const now = new Date().toISOString();
  const { data: claimed, error: claimError } = await supabase
    .from("documents")
    .update({
      status: "imported",
      imported_at: now,
      reviewed_by: reviewedBy,
      reviewed_at: reviewedBy ? now : null,
      ...(withGp ? {} : { practitioner_id: null }), // patient_file documents are never routed to a GP
    })
    .eq("id", doc.id)
    .eq("status", doc.status)
    .is("deleted_at", null)
    .select("id");
  if (claimError) throw new ImportBlocked(`Couldn't update the document: ${claimError.message}`, 500);
  if (!claimed?.length) throw new ImportBlocked("This document was just changed or imported. Reload and try again.", 409);

  try {
    return await getPmsAdapter(supabase).importDocument(doc.id, payload);
  } catch (error) {
    // Hand it back for review if the PMS refused it.
    await supabase
      .from("documents")
      .update({ status: doc.status, imported_at: null, reviewed_by: null, reviewed_at: null, practitioner_id: v.practitioner_id })
      .eq("id", doc.id);
    throw new ImportBlocked(error instanceof Error ? error.message : "Import failed.", 502);
  }
}
