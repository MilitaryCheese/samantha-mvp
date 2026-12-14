import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";
import { ReviewWorkspace } from "@/components/review/review-workspace";
import { getCurrentUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { loadDetail, loadQueue, loadReference } from "@/lib/review/load";
import { QUEUE_TABS, type QueueTab } from "@/lib/review/types";

export const metadata: Metadata = { title: "Review" };

export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  await getCurrentUser();
  const sp = await searchParams;
  const tab = (QUEUE_TABS.find((t) => t.id === sp.tab)?.id ?? "needs_review") as QueueTab;

  const supabase = await createClient();
  const [queue, reference] = await Promise.all([loadQueue(supabase), loadReference(supabase)]);
  const counts = Object.fromEntries(QUEUE_TABS.map((t) => [t.id, queue[t.id].length])) as Record<QueueTab, number>;

  if (Object.values(counts).every((n) => n === 0)) {
    return (
      <EmptyState
        title="Nothing to review"
        description="Uploaded documents appear here once Samantha has read them, ready for you to check and file."
        action={
          <Link href="/upload" className={buttonVariants()}>
            Upload documents
          </Link>
        }
      />
    );
  }

  const items = queue[tab];
  const requested = typeof sp.doc === "string" && z.uuid().safeParse(sp.doc).success ? sp.doc : null;
  const docId = requested ?? items[0]?.id ?? null;
  const detail = docId ? await loadDetail(supabase, docId) : null;

  return <ReviewWorkspace key={tab} tab={tab} counts={counts} items={items} detail={detail} reference={reference} />;
}
