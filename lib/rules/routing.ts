// Category routing and Store In precedence (docs/solution-design.md §1, §2, §10).
// Routing itself is data (categories table); these are the rules applied to it.

export type InboxType = "doctor_inbox" | "patient_file";
export type StoreIn = "correspondence" | "investigations";
export type StoreInSource = "category" | "batch" | "manual";

export const STORE_IN_LABEL: Record<StoreIn, string> = {
  correspondence: "Correspondence",
  investigations: "Investigations",
};

export const INBOX_TYPE_LABEL: Record<InboxType, string> = {
  doctor_inbox: "Doctor's Inbox",
  patient_file: "Patient's File",
};

export const STORE_IN_SOURCE_LABEL: Record<StoreInSource, string> = {
  category: "From category",
  batch: "From batch",
  manual: "Edited",
};

/** Precedence: manual edit > batch preselect > category default. */
export function resolveStoreIn(input: {
  current: StoreIn | null;
  currentSource: StoreInSource | null;
  batchDefault: StoreIn | null;
  categoryDefault: StoreIn | null;
}): { storeIn: StoreIn | null; source: StoreInSource | null } {
  if (input.currentSource === "manual" && input.current) {
    return { storeIn: input.current, source: "manual" };
  }
  if (input.batchDefault) return { storeIn: input.batchDefault, source: "batch" };
  if (input.categoryDefault) return { storeIn: input.categoryDefault, source: "category" };
  return { storeIn: null, source: null };
}

/** Non-blocking warning when a batch value disagrees with the category default. */
export function storeInConflict(input: {
  categoryName: string | null;
  categoryDefault: StoreIn | null;
  storeIn: StoreIn | null;
  source: StoreInSource | null;
}): string | null {
  const { categoryName, categoryDefault, storeIn, source } = input;
  if (source !== "batch" || !categoryName || !categoryDefault || !storeIn) return null;
  if (storeIn === categoryDefault) return null;
  return `${categoryName} usually goes to ${STORE_IN_LABEL[categoryDefault]}.`;
}

/** GP is required only for documents routed to a doctor's inbox. */
export function requiresPractitioner(inboxType: InboxType | null): boolean {
  return inboxType === "doctor_inbox";
}

export const NEW_PATIENT_CATEGORY = "New PT registration form";
