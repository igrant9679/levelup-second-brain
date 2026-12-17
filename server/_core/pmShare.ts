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
 *
 * -342: teammates may also EDIT the records of most kinds (`PM_SHARED_EDIT`): the title, the
 * status and a fixed list of fields, each checked here (`cleanSharedEdit`). Kinds that drive
 * e-mail or the schedule maths stay view-only: delegations (the delegate e-mail loop), RACI,
 * the WBS, baselines and status reports. Nothing can be added or deleted from here.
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

// ── -342: what a teammate may change ─────────────────────────────────────────────
export type PmEditType = "text" | "long" | "date" | "money" | "num" | "pct" | "days" | "bool" | "person" | "choice";
export type PmEditOpt = { v: string; l: string };
export type PmEditField = { k: string; l: string; t: PmEditType; options?: PmEditOpt[]; min?: number; max?: number };
const o = (...vals: Array<string | [string, string]>): PmEditOpt[] => vals.map((x) => (Array.isArray(x) ? { v: x[0], l: x[1] } : { v: x, l: x }));
const TITLE: PmEditField = { k: "title", l: "Title", t: "text" };
const st = (...vals: Array<string | [string, string]>): PmEditField => ({ k: "status", l: "Status", t: "choice", options: o(...vals) });
const PERSON = (k: string, l: string): PmEditField => ({ k, l, t: "person" });
const D = (k: string, l: string): PmEditField => ({ k, l, t: "date" });
const T = (k: string, l: string): PmEditField => ({ k, l, t: "text" });
const L = (k: string, l: string): PmEditField => ({ k, l, t: "long" });
const M = (k: string, l: string): PmEditField => ({ k, l, t: "money" });
const SCORE = (k: string, l: string): PmEditField => ({ k, l, t: "num", min: 1, max: 5 });
const C = (k: string, l: string, ...vals: Array<string | [string, string]>): PmEditField => ({ k, l, t: "choice", options: o("", ...vals) });
/** The same choices as the owner's PM screen (app-pm.js) offers. */
export const PM_SHARED_EDIT: Record<string, PmEditField[]> = {
  milestone: [TITLE, st(["", "Not done"], ["done", "Done"]), D("date", "Date")],
  risk: [TITLE, st("open", "monitoring", "closed"), C("category", "Category", "Schedule", "Cost", "Scope", "Quality", "Resource", "Technical", "Security / compliance", "Client", "Vendor", "Other"),
    SCORE("probability", "Probability (1–5)"), SCORE("impact", "Impact (1–5)"), PERSON("owner", "Owner"), C("response", "Response", "Mitigate", "Avoid", "Transfer", "Accept", "Escalate"),
    L("mitigation", "Mitigation"), L("contingency", "Contingency"), D("triggerDate", "Trigger date"), C("trend", "Trend", ["up", "↑ worsening"], ["flat", "→ steady"], ["down", "↓ improving"])],
  issue: [TITLE, st("open", "in progress", "resolved", "closed"), C("priority", "Priority", "Critical", "High", "Medium", "Low"), PERSON("owner", "Owner"), D("raised", "Raised"), D("due", "Due"),
    L("description", "Description"), L("resolution", "Resolution"), { k: "escalated", l: "Escalated", t: "bool" }],
  assumption: [TITLE, st("unvalidated", "validated", "invalid"), L("description", "Description"), PERSON("owner", "Owner"), D("validateBy", "Validate by"), L("impact", "Impact if wrong")],
  decision: [TITLE, st("proposed", "approved", "superseded"), PERSON("decidedBy", "Decided by"), D("date", "Date"), L("rationale", "Rationale"), L("alternatives", "Alternatives"), L("impact", "Impact")],
  change: [TITLE, st("proposed", "approved", "rejected", "implemented"), L("description", "Description"), M("costImpact", "Cost impact"), { k: "scheduleDays", l: "Schedule impact (days)", t: "days" }],
  stakeholder: [T("role", "Role"), SCORE("influence", "Influence (1–5)"), SCORE("interest", "Interest (1–5)"), C("attitude", "Attitude", "Champion", "Supporter", "Neutral", "Sceptic", "Blocker"), L("needs", "Needs")],
  commplan: [TITLE, T("audienceText", "Audience"), C("channel", "Channel", "Email", "Meeting", "Call", "Report", "Dashboard", "Slack / Teams"),
    C("frequency", "Frequency", ["weekly", "Weekly"], ["biweekly", "Every 2 weeks"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["adhoc", "As needed"]), PERSON("owner", "Owner"), D("lastSent", "Last sent")],
  alloc: [T("role", "Role"), { k: "amount", l: "Amount", t: "num", min: 0, max: 1000 }, C("unit", "Unit", ["pct", "% of their week"], ["hours", "hours per week"]), D("from", "From"), D("to", "To")],
  budgetline: [TITLE, C("category", "Category", "Labor", "Subcontract", "Software", "Hardware", "Travel", "Materials", "Training", "Other"), M("amount", "Amount"), { k: "reserve", l: "Management reserve", t: "bool" }],
  cost: [TITLE, D("date", "Date"), C("category", "Category", "Labor", "Subcontract", "Software", "Hardware", "Travel", "Materials", "Training", "Other"), M("amount", "Amount")],
  contract: [TITLE, T("number", "Number"), T("customer", "Customer"), C("type", "Type", "Firm fixed price (FFP)", "Time and materials (T&M)", "Labor hour (LH)", "Cost plus fixed fee (CPFF)", "Cost plus incentive fee (CPIF)", "Cost plus award fee (CPAF)", "IDIQ task order", "Grant / cooperative agreement", "Commercial / other"),
    D("popStart", "Starts"), D("popEnd", "Ends"), M("ceiling", "Ceiling"), M("funded", "Funded"), M("fee", "Fee")],
  clin: [TITLE, T("number", "Number"), C("type", "Type", "FFP", "T&M", "LH", "CPFF", "CPIF", "CPAF", "ODC", "Option"), M("ceiling", "Ceiling"), M("funded", "Funded")],
  invoice: [TITLE, st("draft", "submitted", "paid"), D("date", "Date"), M("amount", "Amount"), D("paidDate", "Paid on")],
  deliverable: [TITLE, st("pending", "submitted", "accepted", "rejected"), T("cdrl", "CDRL"), D("due", "Due"), C("freq", "How often", ["once", "One time"], ["monthly", "Monthly"], ["quarterly", "Quarterly"], ["annual", "Yearly"])],
  lesson: [TITLE, C("went", "What happened", ["well", "Well — repeat it"], ["badly", "Badly — avoid it"]), T("category", "Category"), L("detail", "Detail"), L("recommendation", "Recommendation")],
  action: [TITLE, st("open", "done"), PERSON("owner", "Owner"), D("due", "Due")],
};
const TEXT_EDIT_MAX = 300, LONG_EDIT_MAX = 4000;
const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Check a teammate's change to one record. `values` holds only the fields they changed.
 * Returns the new title / status / data, or throws a plain-language message.
 * `people` = the person keys they may pick (workspace members, people already on the project).
 */
export function cleanSharedEdit(kind: string, cur: { title: string | null; status: string | null; data: any }, values: Record<string, unknown>, people: Set<string>):
  { title?: string; status?: string | null; data: Record<string, any> } {
  const spec = PM_SHARED_EDIT[kind];
  if (!spec) throw new Error("This kind of record can't be changed from here");
  const by = new Map(spec.map((f) => [f.k, f]));
  const data: Record<string, any> = { ...(cur.data && typeof cur.data === "object" && !Array.isArray(cur.data) ? cur.data : {}) };
  const out: { title?: string; status?: string | null; data: Record<string, any> } = { data };
  for (const [k, raw] of Object.entries(values || {})) {
    const f = by.get(k);
    if (!f) throw new Error("That field can't be changed here");
    const empty = raw == null || raw === "";
    let v: any;
    switch (f.t) {
      case "text": case "long": {
        if (typeof raw !== "string" && raw != null) throw new Error(f.l + ": text expected");
        v = String(raw ?? "").trim();
        if (v.length > (f.t === "long" ? LONG_EDIT_MAX : TEXT_EDIT_MAX)) throw new Error(f.l + " is too long");
        break;
      }
      case "date":
        if (empty) { v = null; break; }
        if (typeof raw !== "string" || !YMD.test(raw)) throw new Error(f.l + ": pick a date");
        v = raw; break;
      case "money": case "num": case "pct": case "days": {
        if (empty) { v = f.t === "money" ? 0 : null; break; }
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(n) || Math.abs(n) > 1e12) throw new Error(f.l + ": a number is needed");
        if ((f.min != null && n < f.min) || (f.max != null && n > f.max)) throw new Error(f.l + `: between ${f.min} and ${f.max}`);
        v = f.t === "money" ? Math.round(n * 100) / 100 : n; break;
      }
      case "bool": v = raw === true || raw === "true" || raw === 1; break;
      case "person":
        if (empty) { v = ""; break; }
        if (typeof raw !== "string" || !people.has(raw)) throw new Error(f.l + ": pick someone from the list");
        v = raw; break;
      case "choice":
        if (!f.options!.some((x) => x.v === String(raw ?? ""))) throw new Error(f.l + ": pick one of the choices");
        v = String(raw ?? ""); break;
    }
    if (k === "title") { if (!v) throw new Error("A title is needed"); out.title = v.slice(0, 500); }
    else if (k === "status") out.status = v || null;
    else data[k] = v;
  }
  return out;
}

export type PmSharedItem = { id: number; title: string; status: string | null; no: string | null; fields: Array<{ l: string; v: string | number | boolean; t: PmFieldType }>; rev?: number; vals?: Record<string, any> };
export type PmSharedGroup = { kind: string; label: string; items: PmSharedItem[]; edit?: PmEditField[] };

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
      const item: PmSharedItem & { _so: number } = { id: r.id, title: String(r.title || d.name || "Untitled").slice(0, 500), status: r.status || null, no, fields, _so: Number(r.sortOrder) || 0 };
      const edit = PM_SHARED_EDIT[spec.kind];
      if (edit) {
        // -342: the current values of the fields they may change (the edit form starts from these)
        item.rev = Number(d._rev) || 0;
        item.vals = {};
        for (const f of edit) {
          if (f.k === "title") item.vals.title = r.title || "";
          else if (f.k === "status") item.vals.status = r.status || "";
          else {
            const v = d[f.k];
            if (v == null || typeof v === "object") continue;
            if (f.t === "person" && !isPersonKey(v)) continue;
            item.vals[f.k] = typeof v === "string" ? v.slice(0, f.t === "long" ? LONG_EDIT_MAX : TEXT_EDIT_MAX) : v;
          }
        }
      }
      return item;
    });
    items.sort((a, b) => a._so - b._so || a.id - b.id);
    const g: PmSharedGroup = { kind: spec.kind, label: spec.label, items: items.map(({ _so, ...x }) => x) };
    if (PM_SHARED_EDIT[spec.kind]) g.edit = PM_SHARED_EDIT[spec.kind];
    groups.push(g);
  }
  return groups;
}
