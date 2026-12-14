// Contact (document source) matching (docs/solution-design.md §7).
import { fmt, type DocLogger } from "@/lib/log";
import { jaroWinkler, normalise } from "./text";
import * as T from "./thresholds";

export type ContactRecord = {
  id: string;
  name: string;
  organisation: string | null;
};

export type ContactCandidate = { contact: ContactRecord; score: number; reasons: string[] };

export type ContactMatch = {
  contactId: string | null;
  freeText: string | null;
  rule: string;
  candidates: ContactCandidate[];
};

const STOP = new Set(["the", "of", "and", "pty", "ltd", "group", "services", "service", "clinic", "centre", "center", "dr"]);
const words = (s: string) => new Set(normalise(s).split(" ").filter((w) => w && !STOP.has(w)));

/** Similarity of two names: best of Jaro-Winkler and word overlap (handles reordering, extra words). */
function similarity(a: string, b: string): number {
  const na = normalise(a);
  const nb = normalise(b);
  if (!na || !nb) return 0;
  const wa = words(a);
  const wb = words(b);
  const shared = [...wa].filter((w) => wb.has(w)).length;
  const overlap = wa.size && wb.size ? shared / Math.min(wa.size, wb.size) : 0;
  return Math.max(jaroWinkler(na, nb), overlap * 0.95);
}

/**
 * How the free text reads when the source isn't in contacts, the way a receptionist would type it:
 *  - investigation: results (imaging, pathology, ECG) → organisation only; the reporting doctor changes per report
 *  - practice_gp:   written by one of the practice's own GPs → organisation only; the GP is already in "User"
 *  - letter:        everything else → "Dr Name, Organisation"
 */
export type ContactStyle = "investigation" | "practice_gp" | "letter";

export function contactFreeText(organisation: string | null, author: string | null, style: ContactStyle): string | null {
  if (style !== "letter") return organisation || author || null;
  return [author, organisation].filter(Boolean).join(", ") || null;
}

export function matchContact(
  organisation: string | null,
  author: string | null,
  contacts: ContactRecord[],
  log: DocLogger,
  style: ContactStyle = "letter",
): ContactMatch {
  const freeText = contactFreeText(organisation, author, style);
  log("contact", `Extracted → organisation "${organisation ?? "–"}", author "${author ?? "–"}" (free-text style: ${style})`);

  if (!organisation && !author) {
    log("contact", "Decision → NO MATCH (no source on document)");
    return { contactId: null, freeText: null, rule: "no source on document", candidates: [] };
  }

  const scored: ContactCandidate[] = contacts
    .map((c) => {
      const targets = [c.name, c.organisation].filter(Boolean) as string[];
      const orgScore = organisation ? Math.max(...targets.map((t) => similarity(organisation, t))) : 0;
      const authorScore = author ? Math.max(...targets.map((t) => similarity(author, t))) : 0;
      const score = Math.max(orgScore, authorScore);
      const reasons = [orgScore >= authorScore ? `organisation ${fmt(orgScore)}` : `author ${fmt(authorScore)}`];
      return { contact: c, score, reasons };
    })
    .sort((a, b) => b.score - a.score);

  const top = scored.slice(0, T.CONTACT_MAX_CANDIDATES);
  log("contact", `Closest contacts → ${top.map((c) => `${c.contact.name} (${c.reasons[0]})`).join(", ") || "none"}`);

  const best = scored[0];
  if (best && best.score >= T.CONTACT_MATCH_MIN && (scored[1]?.score ?? 0) < best.score) {
    log("contact", `Decision → MATCHED ${best.contact.name} (score ${fmt(best.score)} ≥ ${T.CONTACT_MATCH_MIN})`);
    return { contactId: best.contact.id, freeText: null, rule: `score ≥ ${T.CONTACT_MATCH_MIN}`, candidates: top };
  }
  log("contact", `Decision → NO MATCH, prefill free text "${freeText}" (best ${best ? fmt(best.score) : "–"} < ${T.CONTACT_MATCH_MIN})`);
  return { contactId: null, freeText, rule: `best score < ${T.CONTACT_MATCH_MIN}`, candidates: top };
}
