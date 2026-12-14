// PMS integration boundary (docs/solution-design.md §11). Best Practice is the source of truth;
// Samantha only ever talks to it through this interface.

/** Exactly the 8 BP Bulk Document Import fields plus the file reference. */
export type BpImportPayload = {
  patient: { external_id: string; name: string; dob: string };
  date_of_report: string; // YYYY-MM-DD
  subject: string;
  contact_of_source: { contact_id: string | null; name: string };
  inbox_type: "doctor_inbox" | "patient_file";
  store_in: "correspondence" | "investigations";
  user: { external_id: string; name: string } | null; // GP, doctor_inbox only
  category: string;
  file: { storage_path: string; original_filename: string; mime_type: string };
};

export type NewPatient = {
  first_name: string;
  middle_name: string | null;
  last_name: string;
  dob: string; // YYYY-MM-DD
  sex: "F" | "M" | "X" | null;
  medicare_number: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  emergency_contact: string | null;
};

export interface PmsAdapter {
  readonly name: string;
  importDocument(documentId: string, payload: BpImportPayload): Promise<{ externalRef: string }>;
  addPatient(patient: NewPatient, fromDocumentId: string | null): Promise<{ externalId: string; patientId: string }>;
}
