// Save the demo state, and put it back later (e.g. after others have tried the live app).
//
//   node --env-file=.env.local scripts/demo-reset.mjs save            # capture the current state
//   node --env-file=.env.local scripts/demo-reset.mjs reset           # dry run: show what would change
//   node --env-file=.env.local scripts/demo-reset.mjs reset --apply   # actually reset
//   node --env-file=.env.local scripts/demo-reset.mjs purge-bin [--apply]  # permanently empty the recycle bin
//
// The snapshot goes to samples/demo-snapshot.json (gitignored: it contains document details).
// Uses the Supabase secret key, so it bypasses RLS. Local use only. It never touches seed data
// (clinic, categories, GPs, contacts, seeded patients) or files that existed at snapshot time.
//
// Reset:
//   - documents that existed at snapshot → status, filing fields, deleted/imported flags restored
//   - anything created after the snapshot → removed: documents (and their files), uploads,
//     AI runs, match candidates, overrides, imports, and patients added from registration forms

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

globalThis.WebSocket ??= class {}; // Node 20: supabase-js realtime needs a WebSocket global

const SNAPSHOT = path.resolve("samples/demo-snapshot.json");
const [command, flag] = process.argv.slice(2);
const apply = flag === "--apply";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Run with --env-file=.env.local (needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).");
const db = createClient(url, key, { auth: { persistSession: false } });

// Document columns restored on reset (everything a user action can change).
const DOC_COLUMNS = [
  "status", "error_message", "page_count",
  "patient_id", "report_date", "subject", "contact_id", "contact_free_text", "category_id",
  "inbox_type", "store_in", "store_in_source", "practitioner_id",
  "patient_match_status", "confidence", "reviewed_by", "reviewed_at", "imported_at", "deleted_at",
];
const ID_TABLES = ["upload_batches", "extractions", "match_candidates", "field_overrides", "imports", "patients"];

async function all(table, columns) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(columns).range(from, from + 999);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

async function removeIds(table, ids, column = "id") {
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await db.from(table).delete().in(column, ids.slice(i, i + 100));
    if (error) throw new Error(`delete ${table}: ${error.message}`);
  }
}

async function save() {
  const documents = await all("documents", ["id", "storage_path", ...DOC_COLUMNS].join(", "));
  const ids = {};
  for (const t of ID_TABLES) ids[t] = (await all(t, "id")).map((r) => r.id);
  await mkdir(path.dirname(SNAPSHOT), { recursive: true });
  await writeFile(SNAPSHOT, JSON.stringify({ savedAt: new Date().toISOString(), documents, ids }, null, 2));
  console.log(`Saved ${documents.length} documents to ${path.relative(process.cwd(), SNAPSHOT)}`);
  console.log(Object.entries(ids).map(([t, v]) => `  ${t}: ${v.length}`).join("\n"));
}

async function reset() {
  const snap = JSON.parse(await readFile(SNAPSHOT, "utf8").catch(() => {
    throw new Error("No snapshot yet. Run `save` first.");
  }));
  const keep = Object.fromEntries(Object.entries(snap.ids).map(([t, v]) => [t, new Set(v)]));
  const snapDocs = new Map(snap.documents.map((d) => [d.id, d]));

  // What changed since the snapshot
  const current = await all("documents", ["id", "storage_path", ...DOC_COLUMNS].join(", "));
  const newDocs = current.filter((d) => !snapDocs.has(d.id));
  const changedDocs = current.filter((d) => {
    const s = snapDocs.get(d.id);
    return s && DOC_COLUMNS.some((c) => JSON.stringify(d[c]) !== JSON.stringify(s[c]));
  });
  const extra = {};
  for (const t of ID_TABLES) extra[t] = (await all(t, "id")).map((r) => r.id).filter((id) => !keep[t].has(id));
  const missing = snap.documents.filter((d) => !current.some((c) => c.id === d.id));

  console.log(`Snapshot from ${new Date(snap.savedAt).toLocaleString("en-AU", { timeZone: "Australia/Sydney" })}`);
  console.log(`  documents to restore: ${changedDocs.length}`);
  console.log(`  new documents to remove: ${newDocs.length}${newDocs.length ? ` (${newDocs.map((d) => d.storage_path.split("/").pop()).join(", ")})` : ""}`);
  for (const t of ID_TABLES) if (extra[t].length) console.log(`  new ${t} to remove: ${extra[t].length}`);
  if (missing.length) console.log(`  warning: ${missing.length} snapshot documents no longer exist and can't be restored`);

  if (!apply) {
    console.log("\nDry run – nothing changed. Add --apply to reset.");
    return;
  }

  // 1. Rows that point at documents/patients
  await removeIds("match_candidates", extra.match_candidates);
  await removeIds("field_overrides", extra.field_overrides);
  await removeIds("imports", extra.imports);
  await removeIds("extractions", extra.extractions);

  // 2. Put existing documents back (this also unlinks any patients added since)
  for (const d of changedDocs) {
    const s = snapDocs.get(d.id);
    const { error } = await db.from("documents").update(Object.fromEntries(DOC_COLUMNS.map((c) => [c, s[c]]))).eq("id", d.id);
    if (error) throw new Error(`restore document ${d.id}: ${error.message}`);
  }

  // 3. Patients added from registration forms since the snapshot
  if (extra.patients.length) {
    await db.from("documents").update({ patient_id: null }).in("patient_id", extra.patients);
    await removeIds("patients", extra.patients);
  }

  // 4. New documents (uploads, splits, merges) and their files
  if (newDocs.length) {
    const ids = newDocs.map((d) => d.id);
    for (const t of ["match_candidates", "field_overrides", "imports", "extractions"]) await removeIds(t, ids, "document_id");
    await db.from("patients").update({ created_from_document_id: null }).in("created_from_document_id", ids);
    await removeIds("documents", ids);
    const { error } = await db.storage.from("documents").remove(newDocs.map((d) => d.storage_path));
    if (error) console.log(`  note: some files couldn't be removed from storage (${error.message})`);
  }
  await removeIds("upload_batches", extra.upload_batches);

  console.log("\nReset done.");
}

/** Demo housekeeping only: permanently removes recycle-bin documents, their AI runs and files. */
async function purgeBin() {
  const binned = (await all("documents", "id, storage_path, original_filename, deleted_at")).filter((d) => d.deleted_at);
  console.log(`Recycle bin: ${binned.length} document${binned.length === 1 ? "" : "s"}`);
  binned.forEach((d) => console.log(`  ${d.original_filename}`));
  if (!binned.length) return;
  if (!apply) {
    console.log("\nDry run – nothing deleted. Add --apply to delete these permanently.");
    return;
  }
  const ids = binned.map((d) => d.id);
  for (const t of ["match_candidates", "field_overrides", "imports", "extractions"]) await removeIds(t, ids, "document_id");
  await db.from("patients").update({ created_from_document_id: null }).in("created_from_document_id", ids);
  await removeIds("documents", ids);
  const { error } = await db.storage.from("documents").remove(binned.map((d) => d.storage_path));
  if (error) console.log(`  note: some files couldn't be removed from storage (${error.message})`);
  console.log(`\nDeleted ${ids.length} permanently. If you use reset, run \`save\` again now.`);
}

if (command === "save") await save();
else if (command === "reset") await reset();
else if (command === "purge-bin") await purgeBin();
else console.log("Usage: node --env-file=.env.local scripts/demo-reset.mjs save | reset [--apply] | purge-bin [--apply]");
