/** Runs tasks with at most `limit` in flight. Resolves when all have settled. */
export async function runWithConcurrency<T>(items: T[], limit: number, worker: (item: T) => Promise<void>) {
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      try {
        await worker(item);
      } catch {
        // worker reports its own errors
      }
    }
  });
  await Promise.all(runners);
}

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Waits between retries when the AI service is rate limited (free tier: a few requests a minute).
 * Short and capped, so one unlucky document doesn't sit for a minute; ±25 % jitter so documents
 * that were refused together don't all retry at the same moment. ~2 minutes in total.
 */
export const RATE_LIMIT_BACKOFF_S = [4, 8, 12, 15, 20, 20, 20, 20] as const;

export function rateLimitDelayMs(attempt: number): number {
  const base = RATE_LIMIT_BACKOFF_S[Math.min(attempt, RATE_LIMIT_BACKOFF_S.length - 1)] * 1000;
  return Math.round(base * (0.75 + Math.random() * 0.5));
}
