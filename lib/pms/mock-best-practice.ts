import "server-only";
import { randomInt } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { BpImportPayload, NewPatient, PmsAdapter } from "./adapter";

/**
 * Stand-in for Best Practice. Records what would be sent in the imports table and
 * returns fake references. Runs as the signed-in user, so RLS applies.
 */
export class MockBestPracticeAdapter implements PmsAdapter {
  readonly name = "mock_best_practice";

  constructor(private readonly supabase: SupabaseClient) {}

  async importDocument(documentId: string, payload: BpImportPayload) {
    const externalRef = `BP-DOC-${Date.now().toString(36).toUpperCase()}${randomInt(100, 999)}`;
    const { error } = await this.supabase.from("imports").insert({
      document_id: documentId,
      adapter: this.name,
      action: "import_document",
      payload,
      status: "success",
      external_ref: externalRef,
    });
    if (error) throw new Error(`Import failed: ${error.message}`);
    return { externalRef };
  }

  async addPatient(patient: NewPatient, fromDocumentId: string | null) {
    // Next BP-style id after the highest existing one (BP-10001…).
    const { data: last } = await this.supabase
      .from("patients")
      .select("external_id")
      .like("external_id", "BP-%")
      .order("external_id", { ascending: false })
      .limit(1)
      .maybeSingle();
    const n = Number(last?.external_id?.replace(/\D/g, "")) || 10000;
    const externalId = `BP-${n + 1}`;

    const { emergency_contact, ...columns } = patient;
    const { data, error } = await this.supabase
      .from("patients")
      .insert({ ...columns, external_id: externalId, source: "registration_form", created_from_document_id: fromDocumentId })
      .select("id")
      .single();
    if (error) throw new Error(`Couldn't add patient: ${error.message}`);

    const { error: logError } = await this.supabase.from("imports").insert({
      document_id: fromDocumentId,
      adapter: this.name,
      action: "add_patient",
      payload: { ...patient, external_id: externalId, emergency_contact },
      status: "success",
      external_ref: externalId,
    });
    if (logError) throw new Error(`Couldn't log new patient: ${logError.message}`);
    return { externalId, patientId: data.id as string };
  }
}

export function getPmsAdapter(supabase: SupabaseClient): PmsAdapter {
  return new MockBestPracticeAdapter(supabase);
}
