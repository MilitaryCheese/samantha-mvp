"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import "react-pdf/dist/Page/TextLayer.css";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

const MAX_PAGE_WIDTH = 860;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** PDF with page thumbnails. `jump` scrolls to a page; `highlights` marks matching text (evidence quotes). */
export default function PdfViewer({
  url,
  jump,
  highlights,
}: {
  url: string;
  jump: { page: number; nonce: number } | null;
  highlights: string[];
}) {
  const [numPages, setNumPages] = useState(0);
  const [current, setCurrent] = useState(1);
  const [width, setWidth] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Fit pages to the available width
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(Math.min(MAX_PAGE_WIDTH, Math.floor(entry.contentRect.width - 48))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scrolling updates `current` through the IntersectionObserver below.
  const goTo = useCallback((page: number) => {
    scrollRef.current?.querySelector(`[data-page="${page}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  useEffect(() => {
    if (jump && jump.page >= 1 && jump.page <= numPages) goTo(jump.page);
  }, [jump, numPages, goTo]);

  // Track the page in view for the thumbnail highlight
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !numPages) return;
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible) setCurrent(Number((visible.target as HTMLElement).dataset.page));
      },
      { root, threshold: [0.4, 0.7] },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [numPages, width]);

  const quotes = useMemo(() => highlights.map(norm).filter((q) => q.length >= 3), [highlights]);
  const renderText = useCallback(
    ({ str }: { str: string }) => {
      const s = norm(str);
      const hit = s.length >= 3 && quotes.some((q) => q.includes(s) || (s.length > q.length && s.includes(q)));
      return hit ? `<mark>${escapeHtml(str)}</mark>` : escapeHtml(str);
    },
    [quotes],
  );

  const pages = Array.from({ length: numPages }, (_, i) => i + 1);

  return (
    <Document
      file={url}
      onLoadSuccess={({ numPages: n }) => setNumPages(n)}
      loading={<Centered><Loader2 className="size-5 animate-spin text-muted-foreground" /></Centered>}
      error={<Centered>Couldn&apos;t load this PDF. The link may have expired – reload the page.</Centered>}
      className="flex min-h-0 flex-1"
    >
      {numPages > 1 && (
        <nav aria-label="Pages" className="flex w-28 shrink-0 flex-col items-center gap-3 overflow-y-auto border-r bg-muted/30 py-4">
          {pages.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => goTo(p)}
              aria-label={`Page ${p}`}
              aria-current={p === current ? "page" : undefined}
              className="group flex flex-col items-center gap-1"
            >
              <span
                className={cn(
                  "block overflow-hidden rounded-sm bg-white shadow-sm ring-1 transition",
                  p === current ? "ring-2 ring-foreground" : "ring-foreground/10 group-hover:ring-foreground/30",
                )}
              >
                <Page pageNumber={p} width={76} renderTextLayer={false} renderAnnotationLayer={false} loading={<span className="block h-24 w-[76px]" />} />
              </span>
              <span className={cn("text-[0.6875rem] tabular-nums", p === current ? "font-medium text-foreground" : "text-muted-foreground")}>{p}</span>
            </button>
          ))}
        </nav>
      )}
      <div ref={scrollRef} className="min-w-0 flex-1 overflow-y-auto bg-muted/40">
        <div className="flex flex-col items-center gap-6 px-6 py-6">
          {width > 0 &&
            pages.map((p) => (
              <div
                key={p}
                data-page={p}
                className="scroll-mt-6 bg-white shadow-sm ring-1 ring-foreground/10"
              >
                <Page pageNumber={p} width={width} renderAnnotationLayer={false} customTextRenderer={renderText} />
              </div>
            ))}
        </div>
      </div>
    </Document>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">{children}</div>;
}
