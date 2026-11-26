import test from "node:test";
import assert from "node:assert/strict";
import { expiryState, expiryLabel, groupStaff, sortCompany, expiryCounts, defaultTitle, validateRegDoc, isAccepted, inRegister } from "../../public/js/registry.js";

const T = "2026-11-26";
test("expiry state on calendar dates", () => {
  assert.deepEqual(expiryState(null, T), { state: "none", days: null });
  assert.equal(expiryState("2026-07-29", T).state, "expired");
  assert.equal(expiryState("2026-11-25", T).state, "expired");
  assert.equal(expiryState("2026-11-26", T).state, "soon");
  assert.equal(expiryState("2027-01-25", T).state, "soon");   // 60 days
  assert.equal(expiryState("2027-01-26", T).state, "ok");     // 61 days
  assert.equal(expiryState("2026-11-26T23:00:00Z", T).days, 0);
});
test("expiry labels", () => {
  assert.equal(expiryLabel("2026-11-25", T), "Expired yesterday");
  assert.equal(expiryLabel("2026-10-08", T), "Expired 49 days ago");
  assert.equal(expiryLabel("2026-11-26", T), "Expires today");
  assert.equal(expiryLabel("2026-11-27", T), "Expires in 1 day");
  assert.equal(expiryLabel("2028-11-24", T), "");
  assert.equal(expiryLabel(null, T), "");
});
test("staff grouped by person, expired people first, QID before passport", () => {
  const g = groupStaff([
    { person_name: "Shafeel", doc_type: "Passport", expiry_date: "2035-04-05" },
    { person_name: "Ali Sher", doc_type: "Passport", expiry_date: "2028-07-10" },
    { person_name: "ali sher ", doc_type: "QID", expiry_date: "2026-07-29" },
    { person_name: "Aqeel", doc_type: "QID", expiry_date: "2027-05-01" }
  ], T);
  assert.deepEqual(g.map(x => x.name), ["Ali Sher", "Aqeel", "Shafeel"]);
  assert.deepEqual(g[0].docs.map(d => d.doc_type), ["Passport", "QID"].sort((a, b) => ["QID", "Passport"].indexOf(a) - ["QID", "Passport"].indexOf(b)));
  assert.equal(g[0].expired, true);
});
test("company docs sorted by type order then newest", () => {
  const s = sortCompany([
    { doc_type: "Tax card", created_at: "2026-11-01" }, { doc_type: "CR extract", created_at: "2026-10-27" },
    { doc_type: "CR extract", created_at: "2026-11-12" }, { doc_type: "Weird", created_at: "2026-11-20" }, { doc_type: "Commercial licence", created_at: "2026-11-01" }
  ]);
  assert.deepEqual(s.map(d => d.doc_type + d.created_at.slice(5)), ["CR extract11-12", "CR extract10-27", "Commercial licence11-01", "Tax card11-01", "Weird11-20"]);
});
test("counts, titles, validation, file types, register filter", () => {
  assert.deepEqual(expiryCounts([{ expiry_date: "2026-10-01" }, { expiry_date: "2026-12-01" }, { expiry_date: "2029-01-01" }, {}], T), { expired: 1, soon: 1 });
  assert.equal(defaultTitle("staff", "QID", " Ali Sher "), "Ali Sher – QID");
  assert.equal(defaultTitle("company", "CR extract", null), "CR extract");
  assert.equal(validateRegDoc({ section: "staff", doc_type: "QID", person_name: " " }), "Enter the staff member's name.");
  assert.equal(validateRegDoc({ section: "company", doc_type: "" }), "Choose the document type.");
  assert.equal(validateRegDoc({ section: "company", doc_type: "Tax card", issue_date: "2026-08-29", expiry_date: "2026-08-01" }), "Expiry date can't be before the issue date.");
  assert.equal(validateRegDoc({ section: "company", doc_type: "Tax card", issue_date: "2026-08-29", expiry_date: "2027-08-29" }), "");
  assert.equal(validateRegDoc({ section: "x", doc_type: "QID" }), "Choose company or staff.");
  assert.equal(isAccepted({ type: "application/pdf", name: "a.pdf" }), true);
  assert.equal(isAccepted({ type: "", name: "QID.PDF" }), true);
  assert.equal(isAccepted({ type: "application/zip", name: "a.zip" }), false);
  assert.equal(inRegister({ register: "dlusso", register_section: "staff" }, "dlusso", "staff"), true);
  assert.equal(inRegister({ register: "dlusso", register_section: "staff", deleted_at: "x" }, "dlusso"), false);
  assert.equal(inRegister({ register: null }, "dlusso"), false);
});
