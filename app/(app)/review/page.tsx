import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState } from "@/components/empty-state";
import { buttonVariants } from "@/components/ui/button";

export const metadata: Metadata = { title: "Review" };

export default function ReviewPage() {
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
