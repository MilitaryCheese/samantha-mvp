import type { Metadata } from "next";
import { EmptyState } from "@/components/empty-state";

export const metadata: Metadata = { title: "Imported" };

export default function ImportedPage() {
  return (
    <EmptyState
      title="No imports yet"
      description="Documents you import into Best Practice are listed here, with exactly what was sent."
    />
  );
}
