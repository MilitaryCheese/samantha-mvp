// Matching thresholds. Tune by hand; every decision log names the rule it used.

// ---- Patient (docs/solution-design.md §7) ----
/** Surname similarity needed to enter the candidate pool (pool = similar surname ∪ exact DOB). */
export const PATIENT_POOL_SURNAME_MIN = 0.85;
/** Name score weights. */
export const PATIENT_SURNAME_WEIGHT = 0.6;
export const PATIENT_GIVEN_WEIGHT = 0.4;
/** Matched = exactly one candidate with exact DOB and name score ≥ this. */
export const PATIENT_MATCH_NAME_MIN = 0.88;
/** Plausible candidate (counts towards "ambiguous"). */
export const PATIENT_PLAUSIBLE_NAME_MIN = 0.85;
/** With an exact DOB, a weaker name is still plausible. */
export const PATIENT_PLAUSIBLE_NAME_MIN_WITH_DOB = 0.75;
/** Exact DOB + Medicare match is matched even if the name is this weak (nicknames, typos). */
export const PATIENT_MEDICARE_MATCH_NAME_MIN = 0.75;
/** Ranking score: name × DOB factor + Medicare boost. */
export const PATIENT_DOB_MISMATCH_FACTOR = 0.75;
export const PATIENT_MEDICARE_BOOST = 0.15;
export const PATIENT_MAX_CANDIDATES = 5;

// ---- Practitioner (practice GPs) ----
/** Surname similarity for a GP to be considered at all. */
export const GP_SURNAME_MIN = 0.92;
/** Full given name similarity to count as the same first name. */
export const GP_GIVEN_MIN = 0.85;
export const GP_MAX_CANDIDATES = 3;

// ---- Contact (document source) ----
/** Similarity between extracted organisation/author and a contact to auto-select it. */
export const CONTACT_MATCH_MIN = 0.9;
export const CONTACT_MAX_CANDIDATES = 3;
