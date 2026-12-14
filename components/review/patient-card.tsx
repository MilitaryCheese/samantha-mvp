"use client";

import { useState } from "react";
import { Check, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatAuDate, parseAuDate } from "@/lib/dates";
import { cn } from "@/lib/utils";
import type { Extraction } from "@/lib/ai/schema";
import type { Candidate, PatientOption } from "@/lib/review/types";
import { Pill } from "./bits";
import { SearchSelect } from "./search-select";

export const patientName = (p: PatientOption) => [p.first_name, p.middle_name, p.last_name].filter(Boolean).join(" ");
const patientLabel = (p: PatientOption) => `${p.last_name}, ${[p.first_name, p.middle_name].filter(Boolean).join(" ")} · ${formatAuDate(p.dob)}`;

export function PatientCard({
  patients,
  selectedId,
  suggestedId,
  matchStatus,
  candidates,
  extraction,
  isNewPatientForm,
  readOnly,
  onSelect,
  onCreate,
}: {
  patients: PatientOption[];
  selectedId: string | null;
  suggestedId: string | null;
  matchStatus: "matched" | "ambiguous" | "no_match" | null;
  candidates: Candidate[];
  extraction: Extraction | null;
  isNewPatientForm: boolean;
  readOnly: boolean;
  onSelect: (id: string | null) => void;
  onCreate: (patient: NewPatientForm) => Promise<string | null>;
}) {
  const [creating, setCreating] = useState(false);
  const byId = new Map(patients.map((p) => [p.id, p]));
  const selected = selectedId ? byId.get(selectedId) ?? null : null;
  const candidateRows = candidates.map((c) => ({ ...c, patient: byId.get(c.entityId) })).filter((c) => c.patient);

  const x = extraction?.patient;
  const extractedName = [x?.given_names.value, x?.family_name.value].filter(Boolean).join(" ");
  const extractedDob = x?.dob.value ? formatAuDate(x.dob.value) || x.dob.value : null;

  const status = (() => {
    if (selected && selectedId === suggestedId && matchStatus === "matched") return <Pill tone="success"><Check className="size-3" />Matched</Pill>;
    if (selected) return <Pill tone="success"><Check className="size-3" />Selected</Pill>;
    if (isNewPatientForm) {
      return candidateRows.length ? <Pill tone="warning">Possible existing patient</Pill> : <Pill tone="neutral">New patient – not yet registered</Pill>;
    }
    if (matchStatus === "ambiguous" && candidateRows.length) {
      return <Pill tone="warning">{candidateRows.length === 1 ? "1 possible match" : `${candidateRows.length} possible matches`}</Pill>;
    }
    return <Pill tone="danger">No match</Pill>;
  })();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {status}
        {(extractedName || extractedDob) && (
          <span className="text-xs text-muted-foreground">
            Document says: <span className="text-foreground/80">{[extractedName, extractedDob].filter(Boolean).join(" · ")}</span>
          </span>
        )}
      </div>

      {selected && (
        <div className="rounded-md border bg-background px-3 py-2.5">
          <p className="text-sm font-medium">{patientName(selected)}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            DOB {formatAuDate(selected.dob)} · {selected.external_id}
            {selected.medicare_number ? ` · Medicare ${selected.medicare_number}` : ""}
          </p>
          {selected.address && <p className="mt-0.5 truncate text-xs text-muted-foreground">{selected.address}</p>}
        </div>
      )}

      {!readOnly && candidateRows.length > 0 && !(selected && matchStatus === "matched" && selectedId === suggestedId) && (
        <ul className="divide-y rounded-md border">
          {candidateRows.map(({ patient: p, reasons, entityId }) => {
            const isSelected = entityId === selectedId;
            return (
              <li key={entityId} className={cn("flex items-start gap-3 px-3 py-2.5", isSelected && "bg-emerald-50/50")}>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{patientName(p!)}</p>
                  <p className="text-xs text-muted-foreground">
                    DOB {formatAuDate(p!.dob)} · {p!.external_id}
                  </p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {reasons.map((r) => (
                      <span key={r} className={cn("rounded px-1.5 py-0.5 text-[0.6875rem]", /mismatch|differs|missing/i.test(r) ? "bg-red-50 text-red-700" : "bg-muted text-muted-foreground")}>
                        {r}
                      </span>
                    ))}
                  </div>
                </div>
                <Button size="xs" variant={isSelected ? "secondary" : "outline"} onClick={() => onSelect(isSelected ? null : entityId)}>
                  {isSelected ? "Selected" : "Select"}
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {!readOnly && (
        <SearchSelect
          ariaLabel="Search patients"
          items={patients}
          value={selected}
          onChange={(p) => onSelect(p?.id ?? null)}
          getLabel={patientLabel}
          renderItem={(p) => (
            <span className="flex w-full items-baseline justify-between gap-3">
              <span>{patientLabel(p).split(" · ")[0]}</span>
              <span className="text-xs text-muted-foreground tabular-nums">{formatAuDate(p.dob)}</span>
            </span>
          )}
          placeholder="Search patients by name or DOB"
          emptyText="No patient found"
        />
      )}

      {!readOnly && isNewPatientForm && !selected && (
        <>
          <Button variant="outline" size="sm" className="w-full" onClick={() => setCreating(true)}>
            <UserPlus />
            Create patient from this form
          </Button>
          <NewPatientDialog
            open={creating}
            onOpenChange={setCreating}
            initial={initialForm(extraction)}
            onSubmit={async (form) => {
              const error = await onCreate(form);
              if (!error) setCreating(false);
              return error;
            }}
          />
        </>
      )}
    </div>
  );
}

export type NewPatientForm = {
  first_name: string;
  middle_name: string;
  last_name: string;
  dob: string; // DD/MM/YYYY as typed
  sex: "" | "F" | "M" | "X";
  medicare_number: string;
  address: string;
  phone: string;
  email: string;
  emergency_contact: string;
};

function initialForm(x: Extraction | null): NewPatientForm {
  const p = x?.patient;
  const [first = "", ...middle] = (p?.given_names.value ?? "").split(/\s+/).filter(Boolean);
  const sex = p?.sex.value?.toUpperCase();
  return {
    first_name: first,
    middle_name: middle.join(" "),
    last_name: p?.family_name.value ?? "",
    dob: formatAuDate(p?.dob.value) || "",
    sex: sex === "F" || sex === "M" || sex === "X" ? sex : "",
    medicare_number: p?.medicare_number.value ?? "",
    address: p?.address.value ?? "",
    phone: p?.phone.value ?? "",
    email: p?.email.value ?? "",
    emergency_contact: p?.emergency_contact.value ?? "",
  };
}

const FORM_FIELDS: { key: keyof NewPatientForm; label: string; span?: 2; placeholder?: string }[] = [
  { key: "first_name", label: "First name" },
  { key: "middle_name", label: "Middle name" },
  { key: "last_name", label: "Last name" },
  { key: "dob", label: "Date of birth", placeholder: "DD/MM/YYYY" },
  { key: "medicare_number", label: "Medicare number" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Email", span: 2 },
  { key: "address", label: "Address", span: 2 },
  { key: "emergency_contact", label: "Emergency contact", span: 2 },
];

function NewPatientDialog({
  open,
  onOpenChange,
  initial,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: NewPatientForm;
  onSubmit: (form: NewPatientForm) => Promise<string | null>;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: keyof NewPatientForm, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.first_name.trim() || !form.last_name.trim()) return setError("First and last name are required.");
    if (!parseAuDate(form.dob)) return setError("Enter the date of birth as DD/MM/YYYY.");
    setSaving(true);
    setError(await onSubmit(form));
    setSaving(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (o) {
          setForm(initial);
          setError(null);
        }
        onOpenChange(o);
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Create patient from this form</DialogTitle>
          <DialogDescription>Prefilled from the registration form. Check every detail – this adds the patient to Best Practice.</DialogDescription>
        </DialogHeader>
        <form id="new-patient" onSubmit={submit} className="grid grid-cols-2 gap-x-5 gap-y-4">
          {FORM_FIELDS.map((f) => (
            <div key={f.key} className={cn("space-y-1", f.span === 2 && "col-span-2")}>
              <Label htmlFor={`np-${f.key}`}>{f.label}</Label>
              <Input id={`np-${f.key}`} value={form[f.key]} placeholder={f.placeholder} onChange={(e) => set(f.key, e.target.value)} />
            </div>
          ))}
          <div className="space-y-1">
            <Label htmlFor="np-sex">Sex</Label>
            <select
              id="np-sex"
              value={form.sex}
              onChange={(e) => set("sex", e.target.value)}
              className="h-10 w-full border-b border-input bg-transparent text-sm outline-none focus-visible:border-ring"
            >
              <option value="">Not stated</option>
              <option value="F">Female</option>
              <option value="M">Male</option>
              <option value="X">Other</option>
            </select>
          </div>
        </form>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <DialogFooter>
          <Button variant="outline" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="new-patient" disabled={saving}>
            {saving ? "Adding…" : "Add patient"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
