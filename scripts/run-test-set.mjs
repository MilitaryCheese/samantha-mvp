// Runs sample documents through the real upload + process API and writes a CSV
// of extracted fields for accuracy checking.
//
// Usage (dev server running on :3000):
//   node --env-file=.env.local scripts/run-test-set.mjs [count=8] [baseUrl=http://localhost:3000]
//
// Signs in as the demo user with a one-time admin link (no password needed),
// so it needs SUPABASE_SERVICE_ROLE_KEY. Local use only.
// Output: samples/results-<prompt>-<timestamp>.csv (samples/ is gitignored).

import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";

globalThis.WebSocket ??= class {}; // Node 20: supabase-js realtime needs a WebSocket global

const DEMO_EMAIL = "demouser@samantha-mvp.test";
const SAMPLES = path.resolve("samples");
const count = Number(process.argv[2] ?? 8);
const baseUrl = process.argv[3] ?? "http://localhost:3000";
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// 1. Session cookies for the demo user
const jar = new Map();
const ssr = createServerClient(url, anon, {
  cookies: {
    getAll: () => [...jar].map(([name, value]) => ({ name, value })),
    setAll: (list) => list.forEach(({ name, value }) => (value ? jar.set(name, value) : jar.delete(name))),
  },
});
const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL });
if (linkError) throw linkError;
const { error: otpError } = await ssr.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
if (otpError) throw otpError;
const cookie = [...jar].map(([n, v]) => `${n}=${v}`).join("; ");
const api = (p, init = {}) =>
  fetch(baseUrl + p, { ...init, headers: { ...(init.headers ?? {}), cookie, "content-type": "application/json" } });

// 2. Pick the first N PDFs (folder order), skipping .docx
const names = (await readdir(SAMPLES)).filter((n) => /\.pdf$/i.test(n)).sort().slice(0, count);
const files = await Promise.all(
  names.map(async (name, i) => {
    const bytes = await readFile(path.join(SAMPLES, name));
    return { clientId: String(i), name, bytes, size: bytes.length, mimeType: "application/pdf", sha256: createHash("sha256").update(bytes).digest("hex") };
  }),
);

// 3. Register the batch and upload to signed URLs
const reg = await api("/api/uploads", {
  method: "POST",
  body: JSON.stringify({ defaultStoreIn: null, files: files.map(({ clientId, name, size, mimeType, sha256 }) => ({ clientId, name, size, mimeType, sha256 })) }),
});
if (!reg.ok) throw new Error(`upload registration ${reg.status}: ${await reg.text()}`);
const registration = await reg.json();
const storage = createClient(url, anon, { auth: { persistSession: false } }).storage.from("documents");

const rows = [];
let next = 0;
async function worker() {
  while (next < files.length) {
    const f = files[next++];
    const r = registration.files.find((x) => x.clientId === f.clientId);
    const { error } = await storage.uploadToSignedUrl(r.path, r.token, new Blob([f.bytes], { type: f.mimeType }), { contentType: f.mimeType });
    if (error) {
      rows.push({ file: f.name, error: `upload: ${error.message}` });
      continue;
    }
    for (let attempt = 0; attempt < 6; attempt++) {
      const res = await api(`/api/documents/${r.documentId}/process`, { method: "POST" });
      if (res.status === 429) {
        const wait = 5000 * 2 ** attempt;
        console.log(`  ${f.name}: rate limited, waiting ${wait / 1000}s`);
        await new Promise((ok) => setTimeout(ok, wait));
        continue;
      }
      const body = await res.json();
      console.log(`${res.ok && body.status !== "failed" ? "✓" : "✗"} ${f.name} → ${body.category ?? body.error}`);
      rows.push({ file: f.name, documentId: r.documentId, error: body.error });
      break;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);

// 4. Read back the latest extraction per document and write a CSV
const user = createClient(url, anon, { auth: { persistSession: false } });
await user.auth.verifyOtp({ type: "magiclink", token_hash: (await admin.auth.admin.generateLink({ type: "magiclink", email: DEMO_EMAIL })).data.properties.hashed_token });
const ids = rows.map((r) => r.documentId).filter(Boolean);
const { data: extractions } = await user.from("extractions").select("document_id, prompt_version, latency_ms, fields").in("document_id", ids).order("created_at", { ascending: false });

const v = (f) => f?.value ?? "";
const c = (f) => (f?.confidence ?? "") === "" ? "" : Number(f.confidence).toFixed(2);
const header = ["file", "patient_given", "patient_family", "patient_dob", "report_date", "subject", "source_org", "source_author", "addressed_gp", "gp_conf", "category", "category_conf", "notes", "latency_ms", "error"];
const lines = [header.join(",")];
let promptVersion = "unknown";
for (const r of rows.sort((a, b) => a.file.localeCompare(b.file))) {
  const e = extractions?.find((x) => x.document_id === r.documentId);
  const f = e?.fields;
  if (e) promptVersion = e.prompt_version;
  const cells = f
    ? [r.file, v(f.patient.given_names), v(f.patient.family_name), v(f.patient.dob), v(f.report_date), v(f.subject), v(f.source.organisation), v(f.source.author_name), v(f.addressed_gp.name), c(f.addressed_gp.name), v(f.category), c(f.category), f.notes ?? "", e.latency_ms, ""]
    : [r.file, "", "", "", "", "", "", "", "", "", "", "", "", "", r.error ?? "no extraction"];
  lines.push(cells.map((x) => `"${String(x).replaceAll('"', '""')}"`).join(","));
}
const out = path.join(SAMPLES, `results-${promptVersion}-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`);
await writeFile(out, lines.join("\n") + "\n");
console.log(`\nWrote ${out}`);
