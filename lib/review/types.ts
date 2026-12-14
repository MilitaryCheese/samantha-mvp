// Data passed from the review page (server) to the review workspace (client).
import type { Extraction } from "@/lib/ai/schema";
import type { DocumentConfidence } from "@/lib/rules/confidence";
import type { InboxType, StoreIn } from "@/lib/rules/routing";
import type { FilingValues } from "./fields";

export const QUEUE_TABS = [
  { id: "needs_review", label: "Needs review" },
  { id: "ready", label: "Ready" },
  { id: "imported", label: "Imported" },
  { id: "failed", label: "Failed" },
  { id: "recycle_bin", label: "Recycle bin" },
] as const;
export type QueueTab = (typeof QUEUE_TABS)[number]["id"];

export type DocStatus = "uploaded" | "processing" | "needs_review" | "ready" | "imported" | "failed";

export type QueueItem = {
  id: string;
  filename: string;
  mimeType: string;
  status: DocStatus;
  patientName: string | null;
  patientMatch: "matched" | "ambiguous" | "no_match" | null;
  category: string | null;
  band: "high" | "medium" | "low" | null;
  createdAt: string;
};

export type PatientOption = {
  id: string;
  external_id: string;
  first_name: string;
  middle_name: string | null;
  last_name: string;
  dob: string;
  sex: string | null;
  medicare_number: string | null;
  address: string | null;
};
export type PractitionerOption = { id: string; title: string; first_name: string; last_name: string; active: boolean };
export type ContactOption = { id: string; name: string; organisation: string | null; type: string };
export type CategoryOption = { id: string; name: string; inbox_type: InboxType; default_store_in: StoreIn };

export type Reference = {
  patients: PatientOption[];
  practitioners: PractitionerOption[];
  contacts: ContactOption[];
  categories: CategoryOption[];
};

export type Candidate = { entityId: string; score: number; reasons: string[] };

export type ReviewDetail = {
  id: string;
  filename: string;
  mimeType: string;
  status: DocStatus;
  errorMessage: string | null;
  pageCount: number | null;
  deletedAt: string | null;
  importedAt: string | null;
  values: FilingValues;
  suggested: FilingValues | null;
  batchDefault: StoreIn | null;
  patientMatch: "matched" | "ambiguous" | "no_match" | null;
  confidence: DocumentConfidence | null;
  extraction: Extraction | null;
  model: string | null;
  candidates: { patient: Candidate[]; practitioner: Candidate[]; contact: Candidate[] };
  fileUrl: string | null;
  docxHtml: string | null;
  externalRef: string | null;
};
