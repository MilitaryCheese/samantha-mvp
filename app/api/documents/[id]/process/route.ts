import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { RateLimitError } from "@/lib/ai/gemini";
import { processDocument, ProcessError } from "@/lib/documents/process";

// Model calls on multi-page PDFs can take a while.
export const maxDuration = 120;

export async function POST(_request: Request, ctx: RouteContext<"/api/documents/[id]/process">) {
  await getCurrentUser();
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return NextResponse.json({ error: "Invalid document id." }, { status: 400 });
  }

  const supabase = await createClient();
  try {
    const summary = await processDocument(supabase, id);
    return NextResponse.json(summary);
  } catch (error) {
    if (error instanceof RateLimitError) {
      return NextResponse.json({ error: error.message }, { status: 429, headers: { "Retry-After": "10" } });
    }
    if (error instanceof ProcessError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    console.error("process failed", error);
    return NextResponse.json({ error: "Processing failed." }, { status: 500 });
  }
}
