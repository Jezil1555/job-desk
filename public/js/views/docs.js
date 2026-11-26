// Documents & contracts: D'Lusso and Commerx, each with Company documents (CR, licence, AoA…) and
// Staff documents (QID, passport…). Files are ordinary private documents (bucket `documents`, signed 10-minute links),
// tagged with register / section / type / person / reference / dates. Rules live in ../registry.js.
import { esc, fmtDate, todayISO, ago } from "../util.js";
import { fmtBytes, safeFileName } from "../insights.js";
import { state, emit, canWrite, activeWorkspaces } from "../store.js";
import { sb, run, uploadDocument, documentUrl, deleteDocument } from "../api.js";
import { ICON, $, openSheet, closeSheet, sheetHead, toast, toastError, dialog, busy, emptyState } from "../ui.js";
import { REGISTERS, SECTIONS, DOC_TYPES, ACCEPT, isAccepted, expiryState, expiryLabel, inRegister, sortCompany, groupStaff, expiryCounts, defaultTitle, validateRegDoc } from "../registry.js";

const d8 = iso => fmtDate(iso, { day: "numeric", month: "short", year: "numeric" });
const today = () => todayISO(state.tz);
const val = id => ($(id) ? $(id).value.trim() : "");
const draft = { reg: "dlusso", section: "company", id: null };

/** The workspace the register lives in: where register docs already are, else "D'Lusso & Commerx", else the first writable one. */
export function registerWorkspace() {
  const used = state.documents.find(d => d.register && canWrite(d.workspace_id));
  if (used) return used.workspace_id;
  const ws = activeWorkspaces().filter(w => canWrite(w.id));
  return (ws.find(w => /lusso/i.test(w.name) && /commerx/i.test(w.name)) || ws.find(w => /lusso|commerx/i.test(w.name)) || ws[0] || {}).id;
}

function badge(d) {
  const { state: s } = expiryState(d.expiry_date, today());
  if (s === "none") return "";
  const label = expiryLabel(d.expiry_date, today()) || "Valid to " + d8(d.expiry_date);
  return `<span class="exp exp-${s}">${s === "expired" ? ICON.alert : ""}${esc(label)}</span>`;
}

function row(d) {
  const bits = [d.doc_type, d.ref_no ? "Ref " + d.ref_no : "", d.expiry_date ? "Expires " + d8(d.expiry_date) : "", d.size_bytes ? fmtBytes(d.size_bytes) : ""].filter(Boolean);
  return `<div class="trow" data-act="reg-open" data-id="${d.id}" role="button" tabindex="0">
    <span class="kico">${ICON.notes}</span>
    <div class="tmain"><div class="ttitle">${esc(d.title)}</div><div class="tmeta">${bits.map(esc).join(" · ")}</div></div>
    <div class="tside">${badge(d)}</div></div>`;
}

export function renderDocs(view, reg, section) {
  reg = REGISTERS[reg] ? reg : "dlusso";
  section = SECTIONS[section] ? section : "company";
  draft.reg = reg; draft.section = section;
  const t = today();
  const all = state.documents.filter(d => inRegister(d, reg));
  const docs = all.filter(d => d.register_section === section);
  const c = expiryCounts(all, t);
  const ws = registerWorkspace();
  const can = !!ws && canWrite(ws);
  const q = (state.ui.regQ || "").toLowerCase();
  const shown = q ? docs.filter(d => [d.title, d.doc_type, d.person_name, d.ref_no].some(x => String(x || "").toLowerCase().includes(q))) : docs;

  let body;
  if (!docs.length) {
    body = emptyState(section === "staff" ? "No staff documents yet" : "No company documents yet",
      section === "staff" ? "Upload QID and passport copies as PDF. Add the expiry date and J. Desk flags them before they run out." : "Upload the CR, commercial licence, AoA and other official papers as PDF.",
      can ? `<button class="btn primary" data-act="reg-upload">${ICON.plus}Upload PDF</button>` : "");
  } else if (!shown.length) {
    body = `<p class="hint">Nothing matches "${esc(state.ui.regQ)}".</p>`;
  } else if (section === "staff") {
    body = groupStaff(shown, t).map(g => `<section class="sect"><div class="sect-h"><h2>${esc(g.name)}</h2><span class="c">${g.docs.length}</span>${can ? `<button class="linkbtn more" data-act="reg-upload" data-person="${esc(g.name)}">${ICON.plus}Add</button>` : ""}</div>
      <div class="list">${g.docs.map(row).join("")}</div></section>`).join("");
  } else {
    body = `<div class="list">${sortCompany(shown).map(row).join("")}</div>`;
  }

  const counts = Object.keys(SECTIONS).reduce((o, s) => (o[s] = all.filter(d => d.register_section === s).length, o), {});
  view.innerHTML = `
  <div class="page-head"><div><h1>Documents & contracts</h1>
    <p class="sub">${all.length} document${all.length === 1 ? "" : "s"} for ${REGISTERS[reg]}${c.expired ? ` · <b class="bad-text">${c.expired} expired</b>` : ""}${c.soon ? ` · <b class="warn-text">${c.soon} expiring within 60 days</b>` : ""}</p></div>
    ${can ? `<div class="btnrow"><button class="btn primary" data-act="reg-upload">${ICON.plus}Upload PDF</button></div>` : ""}</div>
  <div class="segbtn reg-switch">${Object.entries(REGISTERS).map(([k, l]) => `<button type="button" class="${k === reg ? "on" : ""}" data-act="reg-go" data-href="#/docs/${k}/${section}">${esc(l)}</button>`).join("")}</div>
  <div class="viewtabs">${Object.entries(SECTIONS).map(([k, l]) => `<a href="#/docs/${reg}/${k}" class="${k === section ? "on" : ""}">${l}<span class="c">${counts[k]}</span></a>`).join("")}</div>
  ${docs.length > 6 ? `<div class="filters"><input class="input" id="reg-q" type="search" placeholder="${section === "staff" ? "Find a person, QID, passport…" : "Find a document…"}" value="${esc(state.ui.regQ || "")}"></div>` : ""}
  ${!ws ? `<div class="banner bad">You need a workspace you can edit before you can upload documents.</div>` : ""}
  ${body}
  <p class="hint">${ICON.lock} Stored privately. Files open through links that expire after 10 minutes.</p>`;
}

/* ---------- upload / edit sheet ---------- */
function form(d) {
  const sec = d ? d.register_section : draft.section;
  const reg = d ? d.register : draft.reg;
  const types = DOC_TYPES[sec];
  const people = [...new Set(state.documents.filter(x => x.register === reg && x.register_section === "staff" && x.person_name).map(x => x.person_name.trim()))].sort();
  const v = (k, def = "") => esc(d ? (d[k] || "") : def);
  return `
    ${d ? "" : `<label class="field"><span>PDF file <small>(PDF, or a JPG/PNG photo · max 25 MB)</small></span><input class="input" type="file" id="rg-file" accept="${ACCEPT}"></label>`}
    <div class="grid2">
      <label class="field"><span>Company</span><select class="input" id="rg-reg">${Object.entries(REGISTERS).map(([k, l]) => `<option value="${k}" ${k === reg ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></label>
      <label class="field"><span>Section</span><select class="input" id="rg-sec">${Object.entries(SECTIONS).map(([k, l]) => `<option value="${k}" ${k === sec ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="field"><span>Document type</span><select class="input" id="rg-type">${types.map(x => `<option ${(d ? d.doc_type : draft.type) === x ? "selected" : ""}>${esc(x)}</option>`).join("")}${d && !types.includes(d.doc_type) ? `<option selected>${esc(d.doc_type)}</option>` : ""}</select></label>
      ${sec === "staff" ? `<label class="field"><span>Staff member</span><input class="input" id="rg-person" list="rg-people" value="${v("person_name", draft.person || "")}" placeholder="e.g. Ali Sher"><datalist id="rg-people">${people.map(p => `<option value="${esc(p)}">`).join("")}</datalist></label>` : ""}
      <label class="field"><span>Title <small>(optional)</small></span><input class="input" id="rg-title" value="${v("title")}" placeholder="Defaults to the type${sec === "staff" ? " and name" : ""}"></label>
      <label class="field"><span>Reference no. <small>(optional)</small></span><input class="input" id="rg-ref" value="${v("ref_no")}" maxlength="80" placeholder="${sec === "staff" ? "QID / passport no." : "CR / licence no."}"></label>
      <label class="field"><span>Issue date</span><input class="input" type="date" id="rg-issue" value="${v("issue_date")}"></label>
      <label class="field"><span>Expiry date</span><input class="input" type="date" id="rg-expiry" value="${v("expiry_date")}"></label>
    </div>
    <label class="field"><span>Notes</span><textarea class="input" id="rg-notes" rows="2">${v("notes")}</textarea></label>`;
}

function openUploadSheet(person) {
  draft.id = null; draft.person = person || ""; draft.type = draft.section === "staff" ? (person ? "Passport" : "QID") : "CR extract";
  openSheet(sh => {
    sh.innerHTML = sheetHead("Upload document", `${REGISTERS[draft.reg]} · ${SECTIONS[draft.section]}`) + `
    <form id="regForm" class="sh-body" novalidate>${form(null)}
      <div class="sheet-foot"><button class="btn primary block" type="submit" id="rgSave">Upload</button></div></form>`;
  });
}

function openDocSheet(id) {
  const d = state.documents.find(x => x.id === id); if (!d) return toastError("That document isn't available.");
  draft.id = id;
  openSheet(sh => {
    const doc = state.documents.find(x => x.id === id); if (!doc) { closeSheet(); return; }
    const w = canWrite(doc.workspace_id);
    sh.innerHTML = sheetHead(doc.title, `${REGISTERS[doc.register]} · ${SECTIONS[doc.register_section]} · added ${ago(doc.created_at)}`) + `
    <div class="sh-body">
      <div class="docbox"><span class="kico big">${ICON.notes}</span><div class="tmain"><div class="ttitle">${esc(doc.storage_path ? doc.storage_path.split("/").pop() : doc.title)}</div>
        <div class="tmeta">${esc(doc.mime_type || "file")}${doc.size_bytes ? " · " + fmtBytes(doc.size_bytes) : ""} · stored privately ${badge(doc)}</div></div>
        <button class="btn primary" data-act="reg-file" data-id="${doc.id}">Open</button></div>
      ${w ? `<form id="regForm" style="display:grid;gap:12px" novalidate>${form(doc)}
        <div class="sheet-foot"><button class="btn primary" type="submit" id="rgSave">Save</button><button type="button" class="btn danger" data-act="reg-delete" data-id="${doc.id}">${ICON.trash}Delete</button></div></form>`
        : `<p class="hint">You can view this document but not change it.</p>`}
    </div>`;
  });
}

function readForm() {
  const section = val("rg-sec");
  return { register: val("rg-reg"), register_section: section, doc_type: val("rg-type"), person_name: section === "staff" ? val("rg-person") || null : null,
    title: val("rg-title"), ref_no: val("rg-ref") || null, issue_date: val("rg-issue") || null, expiry_date: val("rg-expiry") || null, notes: val("rg-notes") || null };
}

async function submit() {
  const f = readForm();
  const err = validateRegDoc({ section: f.register_section, doc_type: f.doc_type, person_name: f.person_name, issue_date: f.issue_date, expiry_date: f.expiry_date });
  if (err) return toastError(err);
  const title = f.title || defaultTitle(f.register_section, f.doc_type, f.person_name);
  const category = /contract|agreement|lease/i.test(f.doc_type) ? "contract" : "compliance";
  const btn = $("rgSave"); if (btn.disabled) return;
  if (draft.id) {
    busy(btn, true);
    const r = await run(sb.from("documents").update({ ...f, title, category }).eq("id", draft.id).select().single());
    busy(btn, false);
    if (r.error) return toastError(r.error);
    Object.assign(state.documents.find(x => x.id === draft.id) || {}, r.data);
    closeSheet(); toast("Saved"); emit("data"); return;
  }
  const file = $("rg-file") && $("rg-file").files[0];
  if (!file) return toastError("Choose the PDF to upload.");
  if (!isAccepted(file)) return toastError("Upload a PDF (or a JPG/PNG photo).");
  const ws = registerWorkspace(); if (!ws) return toastError("You need a workspace you can edit first.");
  busy(btn, true, "Uploading…");
  const r = await uploadDocument(file, { workspace_id: ws, title, category, tags: [], ...f, title }, safeFileName);
  busy(btn, false);
  if (r.error) return toastError(r.error);
  closeSheet(); toast("Uploaded");
  if (f.register !== draft.reg || f.register_section !== draft.section) location.hash = `#/docs/${f.register}/${f.register_section}`;
}

/* ---------- events ---------- */
export async function handleDocsClick(act, el) {
  switch (act) {
    case "reg-go": location.hash = el.dataset.href; return true;
    case "reg-upload": openUploadSheet(el.dataset.person); return true;
    case "reg-open": openDocSheet(el.dataset.id); return true;
    case "reg-file": {
      const d = state.documents.find(x => x.id === el.dataset.id); if (!d) return true;
      const win = window.open("", "_blank");
      const r = await documentUrl(d);
      if (r.error) { if (win) win.close(); toastError(r.error); return true; }
      if (win) win.location = r.data; else location.href = r.data;
      return true;
    }
    case "reg-delete": {
      const d = state.documents.find(x => x.id === el.dataset.id); if (!d) return true;
      if (!(await dialog({ title: `Delete "${d.title}"?`, text: "The file is permanently removed from storage. This can't be undone.", confirm: "Delete", danger: true }))) return true;
      const r = await deleteDocument(d); if (r.error) { toastError(r.error); return true; }
      closeSheet(); toast("Document deleted"); return true;
    }
  }
  return false;
}
export function handleDocsChange(e) {
  const id = e.target.id;
  if (id === "rg-sec" || id === "rg-reg") {
    // re-draw the form for the other section's types, keeping what was typed
    const keep = readForm(); const file = $("rg-file") && $("rg-file").files;
    draft.reg = keep.register; draft.section = keep.register_section; draft.type = DOC_TYPES[keep.register_section][0]; draft.person = keep.person_name || "";
    const fm = $("regForm"); if (!fm) return true;
    const foot = fm.querySelector(".sheet-foot").outerHTML;
    const pseudo = draft.id ? { ...state.documents.find(x => x.id === draft.id), ...keep, doc_type: draft.type } : null;
    fm.innerHTML = form(pseudo) + foot;
    if (!draft.id && file && file.length && $("rg-file")) { try { $("rg-file").files = file; } catch (err) {} }
    for (const [k, i] of [["title", "rg-title"], ["ref_no", "rg-ref"], ["issue_date", "rg-issue"], ["expiry_date", "rg-expiry"], ["notes", "rg-notes"]]) if ($(i) && keep[k]) $(i).value = keep[k];
    return true;
  }
  return false;
}
export function handleDocsInput(e, keepFocus) {
  if (e.target.id !== "reg-q") return false;
  state.ui.regQ = e.target.value; keepFocus("reg-q"); return true;
}
export async function handleDocsSubmit(form) {
  if (form.id !== "regForm") return false;
  await submit(); return true;
}
