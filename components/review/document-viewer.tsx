"use client";

import dynamic from "next/dynamic";
import { FileWarning, Loader2, Quote } from "lucide-react";
import type { Evidence } from "@/lib/review/fields";
import type { ReviewDetail } from "@/lib/review/types";
import { MIME } from "@/lib/documents/file-types";

const PdfViewer = dynamic(() => import("./pdf-viewer"), {
  ssr: false,
  loading: () => (
    <div className="flex flex-1 items-center justify-center">
      <Loader2 className="size-5 animate-spin text-muted-foreground" />
    </div>
  ),
});

/** Centre panel: the original document, by type, with the active field's evidence on top. */
export function DocumentViewer({
  detail,
  fieldLabel,
  evidence,
  jump,
  onJump,
}: {
  detail: ReviewDetail;
  fieldLabel: string | null;
  evidence: Evidence[];
  jump: { page: number; nonce: number } | null;
  onJump: (page: number) => void;
}) {
  const isPdf = detail.mimeType === MIME.pdf;
  const isImage = detail.mimeType === MIME.jpeg || detail.mimeType === MIME.png;
  const isDocx = detail.mimeType === MIME.docx;
  const quotes = evidence.map((e) => e.quote).filter((q): q is string => Boolean(q));

  return (
    <section aria-label="Document" className="flex min-h-0 min-w-0 flex-col border-r">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <h2 className="truncate text-sm font-medium" title={detail.filename}>
          {detail.filename}
        </h2>
        {detail.pageCount ? (
          <span className="shrink-0 text-xs text-muted-foreground">
            {detail.pageCount} {detail.pageCount === 1 ? "page" : "pages"}
          </span>
        ) : null}
      </header>

      {fieldLabel && (
        <div className="shrink-0 border-b bg-amber-50/60 px-4 py-2.5">
          <div className="flex items-start gap-2 text-sm">
            <Quote className="mt-0.5 size-3.5 shrink-0 text-amber-700" />
            {quotes.length ? (
              <ul className="min-w-0 space-y-1">
                {evidence.map((e, i) => (
                  <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-xs font-medium text-amber-800">{e.label}</span>
                    <span className="text-foreground/90">“{e.quote}”</span>
                    {e.page && !isDocx ? (
                      <button type="button" onClick={() => onJump(e.page!)} className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                        page {e.page}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                No evidence in the document for <span className="font-medium text-foreground">{fieldLabel.toLowerCase()}</span>.
              </p>
            )}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {!detail.fileUrl ? (
          <Unavailable />
        ) : isPdf ? (
          <PdfViewer url={detail.fileUrl} jump={jump} highlights={quotes} />
        ) : isImage ? (
          <div className="flex-1 overflow-auto bg-muted/40 p-6">
            {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL */}
            <img src={detail.fileUrl} alt={detail.filename} className="mx-auto max-w-full bg-white shadow-sm ring-1 ring-foreground/10" />
          </div>
        ) : isDocx && detail.docxHtml !== null ? (
          <div className="flex-1 overflow-auto bg-muted/40 p-6">
            <iframe
              title={detail.filename}
              sandbox=""
              srcDoc={`<!doctype html><meta charset="utf-8"><style>body{font:14px/1.6 system-ui,sans-serif;color:#1c1917;padding:40px 48px;margin:0}img{max-width:100%}table{border-collapse:collapse}td,th{border:1px solid #e7e5e4;padding:4px 8px}</style>${detail.docxHtml}`}
              className="mx-auto block h-full min-h-[70vh] w-full max-w-[860px] bg-white shadow-sm ring-1 ring-foreground/10"
            />
          </div>
        ) : (
          <Unavailable />
        )}
      </div>
    </section>
  );
}

function Unavailable() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
      <FileWarning className="size-5" />
      Preview unavailable for this file.
    </div>
  );
}
