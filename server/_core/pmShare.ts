/**
 * -340: sharing a project (or a program) shares its PM workspace records, read-only.
 *
 * A teammate the project is shared with (by id, directly or through its portfolio — the same
 * rule as its tasks and notes, -339) sees the owner's PM records for it: delegations,
 * milestones, WBS rows, RACI, RAID, change requests, stakeholders, communication plan,
 * resources, budget and costs, the contract layer, deliverables, reports, lessons.
 *
 * What leaves the server is a SUMMARY: the title, status, number and a short list of plain
 * fields per kind, with person keys ("u:5", "p:12", "c:abc", "me") turned into names. Raw
 * record bodies never go out — no e-mail threads, addresses, phone numbers, report HTML or
 * the owner's templates and PM settings.
 */
export type PmFieldType = "text" | "date" | "money" | "num" | "pct" | "days" | "bool" | "person";
type FieldSpec = [label: string, key: string, type?: PmFieldType];

/** The kinds a teammate sees, in the order they are shown. */
export const PM_SHARED_KINDS: Array<{ kind: string; label: string; fields: FieldSpec[]; prefix?: string }> = [
  { kind: "delegation", label: "Delegated work", fields: [["Delegated to", "personKey", "person"], ["Expected by", "expectedBy", "date"], ["Follow up", "followUp", "date"]] },
  { kind: "milestone", label: "Milestones", fields: [["Date", "date", "date"]] },
  { kind: "wbs", label: "Work breakdown (WBS)", fields: [["Start", "start", "date"], ["Finish", "finish", "date"], ["Days", "duration", "num"], ["Done", "pct", "pct"]] },
  { kind: "raci", label: "RACI", fields: [] },
  { kind: "risk", label: "Risks", prefix: "R", fields: [["Category", "category"], ["Probability", "probability", "num"], ["Impact", "impact", "num"], ["Owner", "owner", "person"], ["Response", "response"], ["Mitigation", "mitigation"], ["Contingency", "contingency"], ["Trigger date", "triggerDate", "date"], ["Trend", "trend"]] },
  { kind: "issue", label: "Issues", prefix: "I", fields: [["Priority", "priority"], ["Owner", "owner", "person"], ["Raised", "raised", "date"], ["Due", "due", "date"], ["Description", "description"], ["Resolution", "resolution"], ["Escalated", "escalated", "bool"]] },
  { kind: "assumption", label: "Assumptions", prefix: "A", fields: [["Description", "description"], ["Owner", "owner", "person"], ["Validate by", "validateBy", "date"], ["Impact", "impact"]] },
  { kind: "decision", label: "Decisions", prefix: "D", fields: [["Decided by", "decidedBy", "person"], ["Date", "date", "date"], ["Rationale", "rationale"], ["Alternatives", "alternatives"], ["Impact", "impact"]] },
  { kind: "change", label: "Change requests", prefix: "CR", fields: [["Cost impact", "costImpact", "money"], ["Schedule impact", "scheduleDays", "days"], ["Decided", "decidedAt", "date"], ["Description", "description"]] },
  { kind: "stakeholder", label: "Stakeholders", fields: [["Person", "personKey", "person"], ["Role", "role"], ["Influence", "influence", "num"], ["Interest", "interest", "num"], ["Attitude", "attitude"], ["Needs", "needs"]] },
  { kind: "commplan", label: "Communication plan", fields: [["Audience", "audienceText"], ["Channel", "channel"], ["Frequency", "frequency"], ["Owner", "owner", "person"], ["Last sent", "lastSent", "date"]] },
  { kind: "alloc", label: "Resources", fields: [["Person", "personKey", "person"], ["Role", "role"], ["Amount", "amount", "num"], ["Unit", "unit"], ["From", "from", "date"], ["To", "to", "date"]] },
  { kind: "budgetline", label: "Budget", fields: [["Category", "category"], ["Amount", "amount", "money"], ["Reserve", "reserve", "bool"]] },
  { kind: "cost", label: "Costs", fields: [["Date", "date", "date"], ["Category", "category"], ["Amount", "amount", "money"]] },
  { kind: "contract", label: "Contract", fields: [["Number", "number"], ["Customer", "customer"], ["Type", "type"], ["Starts", "popStart", "date"], ["Ends", "popEnd", "date"], ["Ceiling", "ceiling", "money"], ["Funded", "funded", "money"], ["Fee", "fee", "money"]] },
  { kind: "clin", label: "Contract line items (CLINs)", fields: [["Number", "number"], ["Type", "type"], ["Ceiling", "ceiling", "money"], ["Funded", "funded", "money"]] },
  { kind: "invoice", label: "Invoices", fields: [["Date", "date", "date"], ["Amount", "amount", "money"], ["Paid", "paidDate", "date"]] },
  { kind: "deliverable", label: "Deliverables", fields: [["CDRL", "cdrl"], ["Due", "due", "date"], ["Frequency", "freq"]] },
  { kind: "report", label: "Status reports", fields: [["Status", "rag"], ["Summary", "summary"]] },
  { kind: "lesson", label: "Lessons learned", fields: [["What happened", "went"], ["Category", "category"], ["Detail", "detail"], ["Recommendation", "recommendation"]] },
  { kind: "action", label: "Action items", fields: [["Owner", "owner", "person"], ["Due", "due", "date"]] },
  { kind: "baseline", label: "Baselines", fields: [["Date", "date", "date"]] },
];
const BY_KIND = new Map(PM_SHARED_KINDS.map((k) => [k.kind, k]));
const TEXT_MAX = 400;

export const PERSON_KEY = /^(?:[upc]:.+|me)$/;
const isPersonKey = (v: unknown) => typeof v === "string" && PERSON_KEY.test(v);

/** Every person key a record's shown fields (and RACI cells) point at. */
export function personKeysOf(rec: { kind: string; data: any }): string[] {
  const spec = BY_KIND.get(rec.kind);
  const d = rec.data && typeof rec.data === "object" ? rec.data : {};
  const out: string[] = [];
  if (!spec) return out;
  for (const [, key, type] of spec.fields) if (type === "person" && isPersonKey(d[key])) out.push(d[key]);
  if (rec.kind === "raci" && d.cells && typeof d.cells === "object") for (const k of Object.keys(d.cells)) if (isPersonKey(k)) out.push(k);
  return out;
}

export type PmSharedItem = { id: number; title: string; status: string | null; no: string | null; fields: Array<{ l: string; v: string | number | boolean; t: PmFieldType }> };
export type PmSharedGroup = { kind: string; label: string; items: PmSharedItem[] };

/**
 * Turn stored rows (already the right owner, project and not deleted) into the groups a
 * teammate sees. `nameOf` maps a person key to a name (unknown keys → "(someone)").
 */
export function summarizePmRecords(rows: Array<{ id: number; kind: string; title: string | null; status: string | null; data: any; sortOrder?: number | null }>, nameOf: (key: string) => string): PmSharedGroup[] {
  const groups: PmSharedGroup[] = [];
  for (const spec of PM_SHARED_KINDS) {
    const mine = rows.filter((r) => r.kind === spec.kind);
    if (!mine.length) continue;
    const items = mine.map((r) => {
      const d = r.data && typeof r.data === "object" ? r.data : {};
      const fields: PmSharedItem["fields"] = [];
      for (const [l, key, t = "text"] of spec.fields) {
        let v = d[key];
        if (v == null || v === "" || (typeof v === "object")) continue;
        if (t === "person") v = isPersonKey(v) ? nameOf(v) : String(v).slice(0, TEXT_MAX);
        else if (t === "bool") { if (!v) continue; v = true; }
        else if (t === "money" || t === "num" || t === "pct" || t === "days") { const n = Number(v); if (!Number.isFinite(n)) continue; v = n; }
        else v = String(v).slice(0, TEXT_MAX);
        if (v === "") continue;
        fields.push({ l, v, t });
      }
      if (spec.kind === "raci" && d.cells && typeof d.cells === "object") {
        const by: Record<string, string[]> = {};
        for (const [k, role] of Object.entries<any>(d.cells)) {
          const letters = String(role || "").toUpperCase().replace(/[^RACI]/g, "");
          for (const ch of letters) (by[ch] ||= []).push(isPersonKey(k) ? nameOf(k) : "(someone)");
        }
        for (const [ch, l] of [["R", "Responsible"], ["A", "Accountable"], ["C", "Consulted"], ["I", "Informed"]] as const) {
          if (by[ch]?.length) fields.push({ l, v: by[ch].join(", "), t: "text" });
        }
      }
      const no = spec.prefix && Number(d.no) > 0 ? spec.prefix + "-" + Number(d.no) : null;
      return { id: r.id, title: String(r.title || d.name || "Untitled").slice(0, 500), status: r.status || null, no, fields, _so: Number(r.sortOrder) || 0 };
    });
    items.sort((a, b) => a._so - b._so || a.id - b.id);
    groups.push({ kind: spec.kind, label: spec.label, items: items.map(({ _so, ...x }) => x) });
  }
  return groups;
}
