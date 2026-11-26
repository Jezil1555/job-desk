// Documents & contracts register — pure rules (no DOM, no network) so they can be unit-tested.
// A register document is an ordinary `documents` row with register = dlusso|commerx and section = company|staff.

export const REGISTERS = { dlusso: "D'Lusso", commerx: "Commerx" };
export const SECTIONS = { company: "Company documents", staff: "Staff documents" };

// Company paperwork first in the order people look for it; contracts at the end.
export const DOC_TYPES = {
  company: ["CR extract", "Commercial licence", "Articles of Association", "AoA amendment", "Establishment card", "Tax card", "Civil Defence certificate", "Labour approval", "Lease contract", "Landlord documents", "Trade name reservation", "Bank letter", "Client contract", "Supplier contract", "Partners' agreement", "Other"],
  staff: ["QID", "Passport", "Visa", "Employment contract", "Offer letter", "Other"]
};

export const SOON_DAYS = 60;
export const ACCEPT = "application/pdf,image/jpeg,image/png";
export const isAccepted = f => !!f && (f.type === "application/pdf" || f.type === "image/jpeg" || f.type === "image/png" || /\.(pdf|jpe?g|png)$/i.test(f.name || ""));

const dayNum = iso => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return Date.UTC(y, m - 1, d) / 86400000; };

/** none | expired | soon | ok — compared on calendar dates (both ISO yyyy-mm-dd). */
export function expiryState(expiry, today) {
  if (!expiry) return { state: "none", days: null };
  const days = dayNum(expiry) - dayNum(today);
  return { state: days < 0 ? "expired" : days <= SOON_DAYS ? "soon" : "ok", days };
}
export function expiryLabel(expiry, today) {
  const { state, days } = expiryState(expiry, today);
  if (state === "none") return "";
  if (state === "expired") return days === -1 ? "Expired yesterday" : `Expired ${-days} days ago`;
  if (days === 0) return "Expires today";
  return state === "soon" ? `Expires in ${days} day${days === 1 ? "" : "s"}` : "";
}

export const inRegister = (d, reg, section) => !d.deleted_at && d.register === reg && (!section || d.register_section === section);

const typeRank = (section, t) => { const i = DOC_TYPES[section].indexOf(t); return i < 0 ? 99 : i; };

/** Company docs sorted by type order, then newest first. */
export function sortCompany(docs) {
  return [...docs].sort((a, b) => typeRank("company", a.doc_type) - typeRank("company", b.doc_type) || String(b.created_at).localeCompare(String(a.created_at)));
}

/** Staff docs grouped by person (case-insensitive), people A–Z, docs by type. People with an expired document come first. */
export function groupStaff(docs, today) {
  const map = new Map();
  for (const d of docs) {
    const name = (d.person_name || "Unnamed").trim();
    const key = name.toLowerCase();
    if (!map.has(key)) map.set(key, { name, docs: [] });
    map.get(key).docs.push(d);
  }
  const groups = [...map.values()].map(g => ({ ...g, docs: g.docs.sort((a, b) => typeRank("staff", a.doc_type) - typeRank("staff", b.doc_type)), expired: g.docs.some(d => expiryState(d.expiry_date, today).state === "expired") }));
  return groups.sort((a, b) => (b.expired - a.expired) || a.name.localeCompare(b.name));
}

/** Counts for the header: expired and expiring within SOON_DAYS. */
export function expiryCounts(docs, today) {
  let expired = 0, soon = 0;
  for (const d of docs) { const s = expiryState(d.expiry_date, today).state; if (s === "expired") expired++; else if (s === "soon") soon++; }
  return { expired, soon };
}

/** Default title when none is typed: "Ali Sher – QID" or "CR extract". */
export const defaultTitle = (section, docType, person) => section === "staff" && person ? `${person.trim()} – ${docType}` : docType;

/** Validation for the upload / edit form. Returns an error message or "". */
export function validateRegDoc({ section, doc_type, person_name, issue_date, expiry_date }) {
  if (!SECTIONS[section]) return "Choose company or staff.";
  if (!doc_type) return "Choose the document type.";
  if (section === "staff" && !(person_name || "").trim()) return "Enter the staff member's name.";
  if (issue_date && expiry_date && expiry_date < issue_date) return "Expiry date can't be before the issue date.";
  return "";
}
