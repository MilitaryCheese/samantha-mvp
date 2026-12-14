import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";

export const metadata: Metadata = { title: "Upload" };

export default function UploadPage() {
  return (
    <EmptyState
      title="Upload documents"
      description="Drop PDFs, Word documents or images here to have Samantha read and file them."
    />
  );
}
