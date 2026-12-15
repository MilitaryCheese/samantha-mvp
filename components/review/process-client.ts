// Client-side: ask the server to read documents, 3 at a time, backing off on rate limits.
import { RATE_LIMIT_BACKOFF_S, rateLimitDelayMs, sleep } from "@/lib/queue";

export async function processDocuments(ids: string[], onProgress?: () => void) {
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const id = ids[next++];
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(`/api/documents/${id}/process`, { method: "POST" });
        if (res.status === 429 && attempt < RATE_LIMIT_BACKOFF_S.length) {
          await sleep(rateLimitDelayMs(attempt));
          continue;
        }
        break;
      }
      onProgress?.();
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}
