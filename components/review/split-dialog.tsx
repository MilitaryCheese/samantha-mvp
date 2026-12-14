"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Range = [number, number];

/** "1-2, 3, 4-6" → [[1,2],[3,3],[4,6]], validated against the page count. */
export function parseRanges(input: string, pageCount: number): { ranges: Range[]; error: string | null } {
  const ranges: Range[] = [];
  const used = new Set<number>();
  for (const part of input.split(",").map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*(?:[-–]\s*(\d+))?$/.exec(part);
    if (!m) return { ranges, error: `"${part}" isn't a page or range.` };
    const from = Number(m[1]);
    const to = Number(m[2] ?? m[1]);
    if (from < 1 || to > pageCount || from > to) return { ranges, error: `${part} isn't within pages 1–${pageCount}.` };
    for (let p = from; p <= to; p++) {
      if (used.has(p)) return { ranges, error: `Page ${p} is in more than one range.` };
      used.add(p);
    }
    ranges.push([from, to]);
  }
  if (ranges.length < 2) return { ranges, error: "Enter at least two ranges, e.g. 1-2, 3-4." };
  return { ranges, error: null };
}

export function SplitDialog({
  open,
  onOpenChange,
  pageCount,
  onSplit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageCount: number;
  onSplit: (ranges: Range[]) => Promise<string | null>;
}) {
  const [text, setText] = useState("");
  const [serverError, setServerError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const { ranges, error } = parseRanges(text, pageCount);
  const unused = pageCount - ranges.reduce((n, [a, b]) => n + b - a + 1, 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (error) return;
    setSaving(true);
    setServerError(await onSplit(ranges));
    setSaving(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setText("");
          setServerError(null);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Split document</DialogTitle>
          <DialogDescription>
            Each range becomes a new document that Samantha reads again. The original ({pageCount} pages) moves to the recycle bin.
          </DialogDescription>
        </DialogHeader>
        <form id="split" onSubmit={submit} className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="split-ranges">Page ranges</Label>
            <Input id="split-ranges" autoFocus value={text} placeholder="e.g. 1-2, 3, 4-6" onChange={(e) => setText(e.target.value)} />
          </div>
          <button
            type="button"
            className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            onClick={() => setText(Array.from({ length: pageCount }, (_, i) => i + 1).join(", "))}
          >
            One document per page
          </button>
          {text.trim() && (error ? (
            <p className="text-sm text-red-700">{error}</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {ranges.map(([a, b], i) => (
                <li key={i} className="flex justify-between">
                  <span>New document {i + 1}</span>
                  <span className="text-muted-foreground">{a === b ? `page ${a}` : `pages ${a}–${b}`}</span>
                </li>
              ))}
              {unused > 0 && <li className="text-xs text-amber-700">{unused} page{unused === 1 ? "" : "s"} not included will stay only in the original.</li>}
            </ul>
          ))}
        </form>
        {serverError && <p className="text-sm text-red-700">{serverError}</p>}
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="split" disabled={!!error || saving}>
            {saving ? "Splitting…" : `Split into ${ranges.length || "…"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
