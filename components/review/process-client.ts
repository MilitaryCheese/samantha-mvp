// Client-side: ask the server to read documents, 3 at a time, backing off on rate limits.
const BACKOFF_MS = [5000, 10000, 20000, 40000, 60000];

export async function processDocuments(ids: string[], onProgress?: () => void) {
  let next = 0;
  async function worker() {
    while (next < ids.length) {
      const id = ids[next++];
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(`/api/documents/${id}/process`, { method: "POST" });
        if (res.status === 429 && attempt < BACKOFF_MS.length) {
          await new Promise((ok) => setTimeout(ok, BACKOFF_MS[attempt]));
          continue;
        }
        break;
      }
      onProgress?.();
    }
  }
  await Promise.all([worker(), worker(), worker()]);
}
