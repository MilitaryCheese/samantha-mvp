import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { isFutureIso, parseIsoDate } from "@/lib/dates";
import { getPmsAdapter } from "@/lib/pms/mock-best-practice";
import { EDITABLE_STATUSES, jsonError, loadEditableDoc, logOverride } from "@/lib/review/server";

const text = (max: number) =>
  z.string().trim().max(max).nullable().transform((v) => v || null);

const body = z.object({
  documentId: z.uuid(),
  first_name: z.string().trim().min(1, "First name is required.").max(80),
  middle_name: text(80),
  last_name: z.string().trim().min(1, "Last name is required.").max(80),
  dob: z.string(),
  sex: z.enum(["F", "M", "X"]).nullable(),
  medicare_number: text(20),
  address: text(200),
  phone: text(30),
  email: text(120),
  emergency_contact: text(200),
});

/**
 * "Create patient from this form" (New PT registration form). Always a human action:
 * adds the patient through the PMS adapter, then links it to the document.
 */
export async function POST(request: Request) {
  await getCurrentUser();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "Invalid patient details.", 400);
  const { documentId, ...patient } = parsed.data;
  const dob = parseIsoDate(patient.dob);
  if (!dob || isFutureIso(dob)) return jsonError("Enter a real date of birth (DD/MM/YYYY).", 400);

  const supabase = await createClient();
  const doc = await loadEditableDoc(supabase, documentId);
  if (!doc) return jsonError("Document not found.", 404);
  if (doc.deleted_at || !EDITABLE_STATUSES.has(doc.status)) return jsonError("This document can't be edited.", 409);

  let created: { externalId: string; patientId: string };
  try {
    created = await getPmsAdapter(supabase).addPatient({ ...patient, dob }, documentId);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Couldn't add patient.", 502);
  }

  const next = { ...doc.values, patient_id: created.patientId };
  const { error } = await supabase.from("documents").update({ patient_id: created.patientId }).eq("id", documentId);
  if (error) return jsonError(`Patient ${created.externalId} added but not linked: ${error.message}`, 500);
  await logOverride(supabase, doc, "patient", next);
  return NextResponse.json(created, { status: 201 });
}
