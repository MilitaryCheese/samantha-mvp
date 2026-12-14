// Accepted upload types (docs/solution-design.md §3). Shared by client and server.

export const MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpeg: "image/jpeg",
  png: "image/png",
} as const;

export type AcceptedMime = (typeof MIME)[keyof typeof MIME];

const BY_EXTENSION: Record<string, AcceptedMime> = {
  pdf: MIME.pdf,
  docx: MIME.docx,
  jpg: MIME.jpeg,
  jpeg: MIME.jpeg,
  png: MIME.png,
};

export const ACCEPTED_MIME_TYPES: readonly AcceptedMime[] = Object.values(MIME);
export const ACCEPT_ATTRIBUTE = ".pdf,.docx,.jpg,.jpeg,.png";
export const MAX_FILE_BYTES = 25 * 1024 * 1024; // matches the storage bucket limit
export const MAX_FILES_PER_BATCH = 50;

export const REJECTED_TYPE_MESSAGE = "Samantha accepts PDF, Word (.docx), JPG and PNG files.";

/** Browser-reported type is unreliable for .docx, so fall back to the extension. */
export function detectMime(name: string, reportedType: string): AcceptedMime | null {
  if ((ACCEPTED_MIME_TYPES as readonly string[]).includes(reportedType)) {
    return reportedType as AcceptedMime;
  }
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  return BY_EXTENSION[ext] ?? null;
}

export function isPdf(mime: string) {
  return mime === MIME.pdf;
}

/** Storage-safe filename that keeps the extension readable. */
export function safeStorageName(name: string): string {
  const cleaned = name.normalize("NFKD").replace(/[^\w.-]+/g, "_").replace(/_+/g, "_");
  return cleaned.slice(-120) || "document";
}
