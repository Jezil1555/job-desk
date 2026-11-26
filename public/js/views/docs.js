// Documents & contracts — a private vault per login.
//   #/docs                       entities + personal categories, with expiry alerts
//   #/docs/e/<entity>/<company|staff>
//   #/docs/p/<category|all|none>
// Files live in the private `vault` bucket under <uid>/<doc id>/<file>; every table is owner-only (RLS), so nobody
// sees anyone else's documents. A document can be shared by link (/s.html?t=…), resolved by the vault-share function.
import { esc, fmtDate, todayISO, ago } from "../util.js";
import { fmtBytes, safeFileName } from "../insights.js";
import { state } from "../store.js";
import { sb, run, deleteDocument } from "../api.js";
import { ICON, $, openSheet, closeSheet, rerenderSheet, sheetHead, toast, toastError, dialog, busy, emptyState } from "../ui.js";
import { SECTIONS, LEGACY_ENTITY, DOC_TYPES, ACCEPT, isAccepted, expiryState, expiryLabel, sortCompany, groupStaff, expiryCounts, defaultTitle, validateRegDoc,
  cleanName, validateName, SHARE_EXPIRY, shareExpiresAt, shareUrl, whatsappUrl, shareState } from "../registry.js";

export const vault = { loaded: false, loading: null, uid: null, entities: [], categories: [], docs: [], shares: [], migrating: null, error: null };
const d8 = iso => fmtDate(iso, { day: "numeric", month: "short", year: "numeric" });
const today = () => todayISO(state.tz);
const val = id => ($(id) ? $(id).value.trim() : "");
const ctx = { entity: null, section: "company", category: null, docId: null, person: "", type: null, newShare: null };
let rerenderView = () => {};

/* ======================= data ======================= */
export async function loadVault(force = false) {
  if (vault.loaded && !force && vault.uid === state.user.id) return;
  if (vault.loading) return vault.loading;
  vault.loading = (async () => {
    const [e, c, d, s] = await Promise.all([
      sb.from("vault_entities").select("*").order("sort").order("name"),
      sb.from("vault_categories").select("*").order("sort").order("name"),
      sb.from("vault_docs").select("*").order("created_at", { ascending: false }),
      sb.from("vault_shares").select("*").order("created_at", { ascending: false })
    ]);
    const err = e.error || c.error || d.error || s.error;
    if (err) vault.error = err.message || "Couldn't load your documents.";
    else Object.assign(vault, { entities: e.data, categories: c.data, docs: d.data, shares: s.data, error: null });
    vault.loaded = true; vault.uid = state.user.id; vault.loading = null;
  })();
  return vault.loading;
}
const entityById = id => vault.entities.find(x => x.id === id);
const catById = id => vault.categories.find(x => x.id === id);
const docById = id => vault.docs.find(x => x.id === id);
const errText = e => typeof e === "string" ? e : (e && e.message) || "Something went wrong.";

async function uploadVaultDoc(file, meta) {
  if (file.size > 25 * 1024 * 1024) return { error: "Files can be up to 25 MB." };
  const id = crypto.randomUUID();
  const path = `${state.user.id}/${id}/${safeFileName(file.name)}`;
  const mime = /pdf|jpeg|png/.test(file.type) ? file.type : /\.pdf$/i.test(file.name) ? "application/pdf" : /\.png$/i.test(file.name) ? "image/png" : "image/jpeg";
  const up = await run(sb.storage.from("vault").upload(path, file, { contentType: mime, upsert: false }));
  if (up.error) return up;
  const r = await run(sb.from("vault_docs").insert({ id, storage_path: path, mime_type: mime, size_bytes: file.size, ...meta }).select().single());
  if (r.error) { await sb.storage.from("vault").remove([path]); return r; }
  vault.docs.unshift(r.data);
  return r;
}
async function deleteVaultDoc(d) {
  const r = await run(sb.from("vault_docs").delete().eq("id", d.id));
  if (r.error) return r;
  await sb.storage.from("vault").remove([d.storage_path]);
  vault.docs = vault.docs.filter(x => x.id !== d.id);
  vault.shares = vault.shares.filter(x => x.doc_id !== d.id);
  return r;
}

/* ---------- one-time move of the older shared-workspace register documents into this login's vault ---------- */
const legacyDocs = () => state.documents.filter(d => d.register && d.kind === "file" && d.created_by === state.user.id && !d.deleted_at);
async function ensureEntity(name) {
  const hit = vault.entities.find(e => e.name.toLowerCase() === name.toLowerCase());
  if (hit) return hit;
  const r = await run(sb.from("vault_entities").insert({ name }).select().single());
  if (r.error) throw new Error(errText(r.error));
  vault.entities.push(r.data); return r.data;
}
async function migrateLegacy() {
  const list = legacyDocs();
  if (!list.length || vault.migrating || vault.migrateTried) return;
  vault.migrateTried = true;
  vault.migrating = { done: 0, total: list.length, failed: 0 }; rerenderView();
  for (const d of list) {
    try {
      const ent = await ensureEntity(LEGACY_ENTITY[d.register] || d.register);
      const dl = await sb.storage.from("documents").download(d.storage_path);
      if (dl.error) throw dl.error;
      const name = d.storage_path.split("/").pop();
      const file = new File([dl.data], name, { type: d.mime_type || dl.data.type || "application/pdf" });
      const r = await uploadVaultDoc(file, { entity_id: ent.id, section: d.register_section, title: d.title, doc_type: d.doc_type, person_name: d.person_name,
        ref_no: d.ref_no, issue_date: d.issue_date, expiry_date: d.expiry_date, notes: d.notes });
      if (r.error) throw new Error(errText(r.error));
      const del = await deleteDocument(d); // removes the old row and its file from the shared workspace bucket
      if (del.error) throw new Error(errText(del.error));
      vault.migrating.done++;
    } catch (e) { console.warn("vault move", d.title, e); vault.migrating.failed++; }
    rerenderView();
  }
  const m = vault.migrating; vault.migrating = null; rerenderView();
  if (m.failed) toastError(`${m.failed} document${m.failed > 1 ? "s" : ""} couldn't be moved. Reload to retry.`);
  else toast(`${m.done} document${m.done > 1 ? "s" : ""} moved into your private vault`);
}

/* ======================= views ======================= */
function badge(d) {
  const { state: s } = expiryState(d.expiry_date, today());
  if (s === "none") return "";
  const label = expiryLabel(d.expiry_date, today()) || "Valid to " + d8(d.expiry_date);
  return `<span class="exp exp-${s}">${s === "expired" ? ICON.alert : ""}${esc(label)}</span>`;
}
const activeShares = d => vault.shares.filter(s => s.doc_id === d.id && shareState(s) === "active").length;
function row(d) {
  const bits = [d.section === "personal" ? (catById(d.category_id) || {}).name : d.doc_type, d.ref_no ? "Ref " + d.ref_no : "", d.expiry_date ? "Expires " + d8(d.expiry_date) : "", d.size_bytes ? fmtBytes(d.size_bytes) : ""].filter(Boolean);
  const sh = activeShares(d);
  return `<div class="trow" data-act="vd-open" data-id="${d.id}" role="button" tabindex="0">
    <span class="kico">${ICON.notes}</span>
    <div class="tmain"><div class="ttitle">${esc(d.title)}</div><div class="tmeta">${bits.map(esc).join(" · ")}${sh ? ` <span class="chip">${ICON.link}Shared</span>` : ""}</div></div>
    <div class="tside">${badge(d)}</div></div>`;
}
const counts = docs => { const c = expiryCounts(docs, today()); return `${c.expired ? `<span class="exp exp-expired">${c.expired} expired</span>` : ""}${c.soon ? `<span class="exp exp-soon">${c.soon} expiring soon</span>` : ""}`; };
const crumbs = parts => `<nav class="crumbs"><a href="#/docs">Docs & contracts</a>${parts.map(p => ` <span>›</span> ${p}`).join("")}</nav>`;

/** Renders the vault and returns the page title. */
export function renderDocs(view, a, b, c, rerender) {
  if (rerender) rerenderView = rerender;
  if (!vault.loaded || vault.uid !== state.user.id) {
    view.innerHTML = `<div class="loading"><div class="spinner"></div>Opening your vault…</div>`;
    loadVault(true).then(() => rerenderView());
    return "Documents & contracts";
  }
  if (vault.error) { view.innerHTML = `<div class="banner bad">${esc(vault.error)} <button class="linkbtn" data-act="reload">Reload</button></div>`; return "Documents & contracts"; }
  if (legacyDocs().length && !vault.migrating) setTimeout(migrateLegacy, 0);
  const mig = vault.migrating ? `<div class="banner">${ICON.lock} Moving your documents into your private vault… ${vault.migrating.done}/${vault.migrating.total}</div>` : "";
  if (a === "e") return renderEntity(view, b, c, mig);
  if (a === "p") return renderPersonal(view, b, mig);
  return renderHomeVault(view, mig);
}

function renderHomeVault(view, mig) {
  const ents = vault.entities, personal = vault.docs.filter(d => d.section === "personal");
  const c = expiryCounts(vault.docs, today());
  const card = (href, title, sub, docs) => `<a class="vcard" href="${href}"><div class="vcard-h"><span class="kico">${ICON.folder}</span><b>${esc(title)}</b></div><small>${sub}</small><div class="vcard-f">${counts(docs)}</div></a>`;
  view.innerHTML = `
  <div class="page-head"><div><h1>Documents & contracts</h1>
    <p class="sub">${vault.docs.length} document${vault.docs.length === 1 ? "" : "s"} · only you can see these${c.expired ? ` · <b class="bad-text">${c.expired} expired</b>` : ""}${c.soon ? ` · <b class="warn-text">${c.soon} expiring within 60 days</b>` : ""}</p></div>
    <div class="btnrow"><button class="btn" data-act="vd-new-cat">${ICON.plus}Personal category</button><button class="btn primary" data-act="vd-new-entity">${ICON.plus}New entity</button></div></div>
  ${mig}
  <section class="sect"><div class="sect-h"><h2>Entities</h2><span class="c">${ents.length}</span></div>
    ${ents.length ? `<div class="vgrid">${ents.map(e => { const docs = vault.docs.filter(d => d.entity_id === e.id); const st = docs.filter(d => d.section === "staff").length;
      return card(`#/docs/e/${e.id}/company`, e.name, `${docs.length - st} company · ${st} staff`, docs); }).join("")}</div>`
      : emptyState("No entities yet", "Add each business you own or manage. Every entity gets Company documents (CR, licence, AoA…) and Staff documents (QID, passport…).", `<button class="btn primary" data-act="vd-new-entity">${ICON.plus}New entity</button>`)}
  </section>
  <section class="sect"><div class="sect-h"><h2>Personal</h2><span class="c">${personal.length}</span>${vault.categories.length || personal.length ? `<a class="more" href="#/docs/p/all">Open</a>` : ""}</div>
    ${vault.categories.length || personal.length ? `<div class="vgrid">${vault.categories.map(k => { const docs = personal.filter(d => d.category_id === k.id); return card(`#/docs/p/${k.id}`, k.name, `${docs.length} document${docs.length === 1 ? "" : "s"}`, docs); }).join("")}
      ${personal.some(d => !d.category_id) ? card("#/docs/p/none", "Uncategorised", `${personal.filter(d => !d.category_id).length} documents`, personal.filter(d => !d.category_id)) : ""}</div>`
      : emptyState("No personal categories yet", "Make your own categories, like Passports & IDs, Property, Insurance or Education, and keep your personal papers here.", `<button class="btn primary" data-act="vd-new-cat">${ICON.plus}New category</button>`)}
  </section>
  <p class="hint">${ICON.lock} Private to your login. Files open through links that expire after 10 minutes. You choose what to share.</p>`;
  return "Documents & contracts";
}

function renderEntity(view, id, section, mig) {
  const e = entityById(id);
  if (!e) { view.innerHTML = crumbs([]) + emptyState("Entity not found", "It may have been deleted.", `<a class="btn" href="#/docs">Back to Docs</a>`); return "Documents & contracts"; }
  section = SECTIONS[section] ? section : "company";
  ctx.entity = e.id; ctx.section = section; ctx.category = null;
  const all = vault.docs.filter(d => d.entity_id === e.id), docs = all.filter(d => d.section === section);
  const q = (state.ui.regQ || "").toLowerCase();
  const shown = q ? docs.filter(d => [d.title, d.doc_type, d.person_name, d.ref_no].some(x => String(x || "").toLowerCase().includes(q))) : docs;
  let body;
  if (!docs.length) body = emptyState(section === "staff" ? "No staff documents yet" : "No company documents yet",
    section === "staff" ? "Upload QID and passport copies as PDF. Add the expiry date and J. Desk flags them before they run out." : "Upload the CR, commercial licence, AoA and other official papers as PDF.",
    `<button class="btn primary" data-act="vd-upload">${ICON.plus}Upload PDF</button>`);
  else if (!shown.length) body = `<p class="hint">Nothing matches "${esc(state.ui.regQ)}".</p>`;
  else if (section === "staff") body = groupStaff(shown, today()).map(g => `<section class="sect"><div class="sect-h"><h2>${esc(g.name)}</h2><span class="c">${g.docs.length}</span><button class="linkbtn more" data-act="vd-upload" data-person="${esc(g.name)}">${ICON.plus}Add</button></div>
      <div class="list">${g.docs.map(row).join("")}</div></section>`).join("");
  else body = `<div class="list">${sortCompany(shown).map(row).join("")}</div>`;
  const n = s => all.filter(d => d.section === s).length;
  view.innerHTML = `${crumbs([esc(e.name)])}
  <div class="page-head"><div><h1>${esc(e.name)}</h1><p class="sub">${all.length} document${all.length === 1 ? "" : "s"} ${counts(all)}</p></div>
    <div class="btnrow"><button class="btn" data-act="vd-entity-menu" data-id="${e.id}">${ICON.settings}Entity</button><button class="btn primary" data-act="vd-upload">${ICON.plus}Upload PDF</button></div></div>
  ${mig}
  <div class="viewtabs">${Object.entries(SECTIONS).map(([k, l]) => `<a href="#/docs/e/${e.id}/${k}" class="${k === section ? "on" : ""}">${l}<span class="c">${n(k)}</span></a>`).join("")}</div>
  ${docs.length > 6 ? `<div class="filters"><input class="input" id="reg-q" type="search" placeholder="${section === "staff" ? "Find a person, QID, passport…" : "Find a document…"}" value="${esc(state.ui.regQ || "")}"></div>` : ""}
  ${body}`;
  return e.name;
}

function renderPersonal(view, cat, mig) {
  const personal = vault.docs.filter(d => d.section === "personal");
  cat = cat || "all";
  const k = !["all", "none"].includes(cat) ? catById(cat) : null;
  if (!["all", "none"].includes(cat) && !k) { view.innerHTML = crumbs(["Personal"]) + emptyState("Category not found", "It may have been deleted.", `<a class="btn" href="#/docs/p/all">All personal</a>`); return "Personal documents"; }
  ctx.entity = null; ctx.section = "personal"; ctx.category = k ? k.id : null;
  const docs = cat === "none" ? personal.filter(d => !d.category_id) : k ? personal.filter(d => d.category_id === k.id) : personal;
  const tabs = [["all", "All", personal.length], ...vault.categories.map(c => [c.id, c.name, personal.filter(d => d.category_id === c.id).length]), ...(personal.some(d => !d.category_id) ? [["none", "Uncategorised", personal.filter(d => !d.category_id).length]] : [])];
  view.innerHTML = `${crumbs(["Personal"])}
  <div class="page-head"><div><h1>${k ? esc(k.name) : "Personal documents"}</h1><p class="sub">${docs.length} document${docs.length === 1 ? "" : "s"} ${counts(docs)}</p></div>
    <div class="btnrow">${k ? `<button class="btn" data-act="vd-cat-menu" data-id="${k.id}">${ICON.settings}Category</button>` : ""}<button class="btn" data-act="vd-new-cat">${ICON.plus}Category</button><button class="btn primary" data-act="vd-upload">${ICON.plus}Upload PDF</button></div></div>
  ${mig}
  <div class="viewtabs">${tabs.map(([id, l, n]) => `<a href="#/docs/p/${id}" class="${cat === id ? "on" : ""}">${esc(l)}<span class="c">${n}</span></a>`).join("")}</div>
  ${docs.length ? `<div class="list">${docs.map(row).join("")}</div>` : emptyState("Nothing here yet", vault.categories.length ? "Upload a PDF and pick a category for it." : "Create a category first, like Passports & IDs, Property or Insurance.",
    vault.categories.length ? `<button class="btn primary" data-act="vd-upload">${ICON.plus}Upload PDF</button>` : `<button class="btn primary" data-act="vd-new-cat">${ICON.plus}New category</button>`)}`;
  return k ? k.name : "Personal documents";
}

/* ======================= sheets ======================= */
const fileField = () => `<label class="field"><span>PDF file <small>(PDF, or a JPG/PNG photo · max 25 MB)</small></span><input class="input" type="file" id="rg-file" accept="${ACCEPT}"></label>`;
function form(d) {
  const sec = d ? d.section : ctx.section;
  const entId = d ? d.entity_id : ctx.entity;
  const v = (key, def = "") => esc(d ? (d[key] || "") : def);
  const dates = `<label class="field"><span>Issue date</span><input class="input" type="date" id="rg-issue" value="${v("issue_date")}"></label>
      <label class="field"><span>Expiry date</span><input class="input" type="date" id="rg-expiry" value="${v("expiry_date")}"></label>`;
  const notes = `<label class="field"><span>Notes</span><textarea class="input" id="rg-notes" rows="2" maxlength="2000">${v("notes")}</textarea></label>`;
  if (sec === "personal") {
    const cat = d ? d.category_id : ctx.category;
    return `${d ? "" : fileField()}<input type="hidden" id="rg-sec" value="personal">
    <div class="grid2">
      <label class="field"><span>Name</span><input class="input" id="rg-title" value="${v("title")}" maxlength="200" placeholder="e.g. Passport – Jezil"></label>
      <label class="field"><span>Category</span><select class="input" id="rg-cat"><option value="">Uncategorised</option>${vault.categories.map(c => `<option value="${c.id}" ${c.id === cat ? "selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
      <label class="field"><span>Reference no. <small>(optional)</small></span><input class="input" id="rg-ref" value="${v("ref_no")}" maxlength="80"></label>
      ${dates}
    </div>${notes}`;
  }
  const types = DOC_TYPES[sec];
  const people = [...new Set(vault.docs.filter(x => x.entity_id === entId && x.section === "staff" && x.person_name).map(x => x.person_name.trim()))].sort();
  const curType = d ? d.doc_type : ctx.type;
  return `${d ? "" : fileField()}
    <div class="grid2">
      <label class="field"><span>Entity</span><select class="input" id="rg-ent">${vault.entities.map(e => `<option value="${e.id}" ${e.id === entId ? "selected" : ""}>${esc(e.name)}</option>`).join("")}</select></label>
      <label class="field"><span>Section</span><select class="input" id="rg-sec">${Object.entries(SECTIONS).map(([k, l]) => `<option value="${k}" ${k === sec ? "selected" : ""}>${l}</option>`).join("")}</select></label>
      <label class="field"><span>Document type</span><select class="input" id="rg-type">${types.map(x => `<option ${curType === x ? "selected" : ""}>${esc(x)}</option>`).join("")}${curType && !types.includes(curType) ? `<option selected>${esc(curType)}</option>` : ""}</select></label>
      ${sec === "staff" ? `<label class="field"><span>Staff member</span><input class="input" id="rg-person" list="rg-people" value="${v("person_name", ctx.person || "")}" maxlength="120" placeholder="e.g. Ali Sher"><datalist id="rg-people">${people.map(p => `<option value="${esc(p)}">`).join("")}</datalist></label>` : ""}
      <label class="field"><span>Title <small>(optional)</small></span><input class="input" id="rg-title" value="${v("title")}" maxlength="200" placeholder="Defaults to the type${sec === "staff" ? " and name" : ""}"></label>
      <label class="field"><span>Reference no. <small>(optional)</small></span><input class="input" id="rg-ref" value="${v("ref_no")}" maxlength="80" placeholder="${sec === "staff" ? "QID / passport no." : "CR / licence no."}"></label>
      ${dates}
    </div>${notes}`;
}

function openUploadSheet(person) {
  if (ctx.section !== "personal" && !vault.entities.length) return toastError("Create an entity first.");
  ctx.docId = null; ctx.person = person || ""; ctx.type = ctx.section === "staff" ? (person ? "Passport" : "QID") : ctx.section === "company" ? "CR extract" : null;
  const where = ctx.section === "personal" ? "Personal" + (ctx.category ? " · " + (catById(ctx.category) || {}).name : "") : `${(entityById(ctx.entity) || {}).name} · ${SECTIONS[ctx.section]}`;
  openSheet(sh => {
    sh.innerHTML = sheetHead("Upload document", esc(where)) + `
    <form id="regForm" class="sh-body" novalidate>${form(null)}
      <div class="sheet-foot"><button class="btn primary block" type="submit" id="rgSave">Upload</button></div></form>`;
  });
}

function openDocSheet(id) {
  if (!docById(id)) return toastError("That document isn't available.");
  ctx.docId = id;
  openSheet(sh => {
    const d = docById(id); if (!d) { closeSheet(); return; }
    const where = d.section === "personal" ? "Personal" + (d.category_id ? " · " + ((catById(d.category_id) || {}).name || "") : "") : `${((entityById(d.entity_id) || {}).name || "")} · ${SECTIONS[d.section]}`;
    sh.innerHTML = sheetHead(d.title, `${esc(where)} · added ${ago(d.created_at)}`) + `
    <div class="sh-body">
      <div class="docbox"><span class="kico big">${ICON.notes}</span><div class="tmain"><div class="ttitle">${esc(d.storage_path.split("/").pop())}</div>
        <div class="tmeta">${esc(d.mime_type || "file")}${d.size_bytes ? " · " + fmtBytes(d.size_bytes) : ""} · private ${badge(d)}</div></div>
        <div class="btnrow"><button class="btn" data-act="vd-share" data-id="${d.id}">${ICON.link}Share</button><button class="btn primary" data-act="vd-file" data-id="${d.id}">Open</button></div></div>
      <form id="regForm" style="display:grid;gap:12px" novalidate>${form(d)}
        <div class="sheet-foot"><button class="btn primary" type="submit" id="rgSave">Save</button><button type="button" class="btn danger" data-act="vd-delete" data-id="${d.id}">${ICON.trash}Delete</button></div></form>
    </div>`;
  });
}

const shareName = () => { try { return localStorage.getItem("jd-share-name") || ""; } catch (e) { return ""; } };
function openShareSheet(id) {
  if (!docById(id)) return;
  ctx.docId = id; ctx.newShare = null;
  openSheet(sh => {
    const doc = docById(id); if (!doc) { closeSheet(); return; }
    const links = vault.shares.filter(s => s.doc_id === id);
    const fresh = ctx.newShare ? vault.shares.find(s => s.id === ctx.newShare) : null;
    const url = fresh ? shareUrl(location.origin, fresh.token) : "";
    sh.innerHTML = sheetHead("Share document", esc(doc.title)) + `
    <div class="sh-body">
      ${fresh ? `<div class="sharebox"><p><b>Link ready.</b> Anyone with this link can view and download this one document.</p>
        <input class="input" id="vs-url" readonly value="${esc(url)}">
        <div class="btnrow"><button class="btn primary" data-act="vs-copy" data-url="${esc(url)}">${ICON.link}Copy link</button><a class="btn" href="${esc(whatsappUrl(doc.title, url))}" target="_blank" rel="noopener">WhatsApp</a>${navigator.share ? `<button class="btn" data-act="vs-native" data-url="${esc(url)}">More…</button>` : ""}</div></div>`
      : `<form id="shareForm" style="display:grid;gap:12px" novalidate>
        ${doc.section === "staff" ? `<div class="banner bad">${ICON.alert} This is a staff ID document. Anyone with the link can open it, so only share it where it's needed.</div>` : ""}
        <div class="grid2">
          <label class="field"><span>Shared by <small>(shown on the page)</small></span><input class="input" id="vs-name" maxlength="80" value="${esc(shareName() || (state.me && state.me.display_name) || "")}"></label>
          <label class="field"><span>Link</span><select class="input" id="vs-exp">${Object.entries(SHARE_EXPIRY).map(([k, l]) => `<option value="${k}" ${k === "never" ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        </div>
        <p class="hint">People who open it see the document name, who shared it, and View / Download buttons. You can turn the link off any time.</p>
        <button class="btn primary block" type="submit" id="vsSave">${ICON.link}Create share link</button></form>`}
      ${links.length ? `<section class="sect"><div class="sect-h"><h2>Links for this document</h2><span class="c">${links.length}</span></div><div class="list">${links.map(s => {
        const st = shareState(s);
        return `<div class="trow nohover"><span class="kico">${ICON.link}</span><div class="tmain"><div class="ttitle">Shared by ${esc(s.shared_by)}</div>
          <div class="tmeta">Created ${ago(s.created_at)} · ${s.view_count} view${s.view_count === 1 ? "" : "s"}${s.expires_at ? " · until " + d8(s.expires_at.slice(0, 10)) : ""} · ${st === "active" ? "Active" : st === "expired" ? "Expired" : "Turned off"}</div></div>
          <div class="tside">${st === "active" ? `<button class="btn sm" data-act="vs-copy" data-url="${esc(shareUrl(location.origin, s.token))}">Copy</button><button class="btn sm danger" data-act="vs-revoke" data-id="${s.id}">Turn off</button>` : ""}</div></div>`; }).join("")}</div></section>` : ""}
    </div>`;
  });
}

function nameSheet({ title, label, value = "", act, id = "", del = null }) {
  openSheet(sh => {
    sh.innerHTML = sheetHead(title) + `<form id="vnForm" class="sh-body" data-kind="${act}" data-id="${id}" novalidate>
      <label class="field"><span>${label}</span><input class="input" id="vn-name" value="${esc(value)}" maxlength="80"></label>
      <div class="sheet-foot"><button class="btn primary" type="submit" id="vnSave">Save</button>${del ? `<button type="button" class="btn danger" data-act="${del}" data-id="${id}">${ICON.trash}Delete</button>` : ""}</div></form>`;
    setTimeout(() => $("vn-name") && $("vn-name").focus(), 50);
  });
}

/* ======================= saving ======================= */
function readForm() {
  const section = val("rg-sec");
  if (section === "personal") return { section, entity_id: null, category_id: val("rg-cat") || null, title: val("rg-title"), doc_type: null, person_name: null,
    ref_no: val("rg-ref") || null, issue_date: val("rg-issue") || null, expiry_date: val("rg-expiry") || null, notes: val("rg-notes") || null };
  return { section, entity_id: val("rg-ent"), category_id: null, doc_type: val("rg-type"), person_name: section === "staff" ? val("rg-person") || null : null,
    title: val("rg-title"), ref_no: val("rg-ref") || null, issue_date: val("rg-issue") || null, expiry_date: val("rg-expiry") || null, notes: val("rg-notes") || null };
}

async function submitDoc() {
  const f = readForm();
  const err = validateRegDoc({ section: f.section, doc_type: f.doc_type, person_name: f.person_name, issue_date: f.issue_date, expiry_date: f.expiry_date, title: f.title });
  if (err) return toastError(err);
  if (f.section !== "personal" && !f.entity_id) return toastError("Create an entity first.");
  f.title = f.title || defaultTitle(f.section, f.doc_type, f.person_name);
  const btn = $("rgSave"); if (btn.disabled) return;
  if (ctx.docId) {
    busy(btn, true);
    const r = await run(sb.from("vault_docs").update(f).eq("id", ctx.docId).select().single());
    busy(btn, false);
    if (r.error) return toastError(errText(r.error));
    Object.assign(docById(ctx.docId) || {}, r.data);
    closeSheet(); toast("Saved"); rerenderView(); return;
  }
  const file = $("rg-file") && $("rg-file").files[0];
  if (!file) return toastError("Choose the PDF to upload.");
  if (!isAccepted(file)) return toastError("Upload a PDF (or a JPG/PNG photo).");
  busy(btn, true, "Uploading…");
  const r = await uploadVaultDoc(file, f);
  busy(btn, false);
  if (r.error) return toastError(errText(r.error));
  closeSheet(); toast("Uploaded");
  const target = f.section === "personal" ? `#/docs/p/${f.category_id || "none"}` : `#/docs/e/${f.entity_id}/${f.section}`;
  if (location.hash !== target && !(f.section === "personal" && location.hash === "#/docs/p/all")) location.hash = target; else rerenderView();
}

async function submitShare() {
  const name = cleanName(val("vs-name"));
  if (!name) return toastError("Enter the name to show as the sender.");
  const btn = $("vsSave"); if (btn.disabled) return; busy(btn, true, "Creating…");
  const r = await run(sb.from("vault_shares").insert({ doc_id: ctx.docId, shared_by: name, expires_at: shareExpiresAt(val("vs-exp")) }).select().single());
  busy(btn, false);
  if (r.error) return toastError(errText(r.error));
  try { localStorage.setItem("jd-share-name", name); } catch (e) {}
  vault.shares.unshift(r.data); ctx.newShare = r.data.id; rerenderSheet(); rerenderView();
}

async function submitName(form) {
  const kind = form.dataset.kind, id = form.dataset.id, name = cleanName(val("vn-name"));
  const isEnt = kind.startsWith("ent");
  const list = (isEnt ? vault.entities : vault.categories).filter(x => x.id !== id).map(x => x.name);
  const err = validateName(name, list, isEnt ? 80 : 60); if (err) return toastError(err);
  const table = isEnt ? "vault_entities" : "vault_categories";
  const btn = $("vnSave"); busy(btn, true);
  const r = id ? await run(sb.from(table).update({ name }).eq("id", id).select().single()) : await run(sb.from(table).insert({ name }).select().single());
  busy(btn, false);
  if (r.error) return toastError(errText(r.error));
  const arr = isEnt ? vault.entities : vault.categories;
  if (id) Object.assign(arr.find(x => x.id === id) || {}, r.data); else arr.push(r.data);
  closeSheet(); toast(id ? "Renamed" : isEnt ? "Entity created" : "Category created");
  if (!id) location.hash = isEnt ? `#/docs/e/${r.data.id}/company` : `#/docs/p/${r.data.id}`; else rerenderView();
}

async function copyText(url) {
  try { await navigator.clipboard.writeText(url); toast("Link copied — paste it in WhatsApp"); }
  catch (e) { const i = $("vs-url"); if (i) { i.select(); toast("Select the link and copy it"); } else toast(url); }
}

/* ======================= events ======================= */
export async function handleDocsClick(act, el) {
  if (!act.startsWith("vd-") && !act.startsWith("vs-")) return false;
  const id = el.dataset.id;
  switch (act) {
    case "vd-upload": openUploadSheet(el.dataset.person); return true;
    case "vd-open": openDocSheet(id); return true;
    case "vd-share": openShareSheet(id); return true;
    case "vd-new-entity": nameSheet({ title: "New entity", label: "Entity name (a company or business)", act: "ent-new" }); return true;
    case "vd-new-cat": nameSheet({ title: "New personal category", label: "Category name (e.g. Passports & IDs, Property, Insurance)", act: "cat-new" }); return true;
    case "vd-entity-menu": { const e = entityById(id); if (e) nameSheet({ title: "Entity", label: "Name", value: e.name, act: "ent-edit", id, del: "vd-entity-del" }); return true; }
    case "vd-cat-menu": { const c = catById(id); if (c) nameSheet({ title: "Category", label: "Name", value: c.name, act: "cat-edit", id, del: "vd-cat-del" }); return true; }
    case "vd-entity-del": {
      const e = entityById(id); if (!e) return true;
      if (vault.docs.some(d => d.entity_id === id)) { toastError("Delete its documents first."); return true; }
      if (!(await dialog({ title: `Delete "${e.name}"?`, text: "The entity has no documents, so nothing else is removed.", confirm: "Delete", danger: true }))) return true;
      const r = await run(sb.from("vault_entities").delete().eq("id", id)); if (r.error) { toastError(errText(r.error)); return true; }
      vault.entities = vault.entities.filter(x => x.id !== id); closeSheet(); location.hash = "#/docs"; return true;
    }
    case "vd-cat-del": {
      const c = catById(id); if (!c) return true;
      const n = vault.docs.filter(d => d.category_id === id).length;
      if (!(await dialog({ title: `Delete "${c.name}"?`, text: n ? `Its ${n} document${n > 1 ? "s" : ""} stay in your vault as Uncategorised.` : "The category is empty.", confirm: "Delete", danger: true }))) return true;
      const r = await run(sb.from("vault_categories").delete().eq("id", id)); if (r.error) { toastError(errText(r.error)); return true; }
      vault.categories = vault.categories.filter(x => x.id !== id); vault.docs.forEach(d => { if (d.category_id === id) d.category_id = null; });
      closeSheet(); location.hash = "#/docs/p/all"; return true;
    }
    case "vd-file": {
      const d = docById(id); if (!d) return true;
      const win = window.open("", "_blank");
      const r = await run(sb.storage.from("vault").createSignedUrl(d.storage_path, 600));
      if (r.error) { if (win) win.close(); toastError(errText(r.error)); return true; }
      if (win) win.location = r.data.signedUrl; else location.href = r.data.signedUrl;
      return true;
    }
    case "vd-delete": {
      const d = docById(id); if (!d) return true;
      const n = activeShares(d);
      if (!(await dialog({ title: `Delete "${d.title}"?`, text: `The file is permanently removed from your vault${n ? ` and its ${n} share link${n > 1 ? "s stop" : " stops"} working` : ""}. This can't be undone.`, confirm: "Delete", danger: true }))) return true;
      const r = await deleteVaultDoc(d); if (r.error) { toastError(errText(r.error)); return true; }
      closeSheet(); toast("Document deleted"); rerenderView(); return true;
    }
    case "vs-copy": await copyText(el.dataset.url); return true;
    case "vs-native": try { await navigator.share({ title: (docById(ctx.docId) || {}).title, url: el.dataset.url }); } catch (e) {} return true;
    case "vs-revoke": {
      if (!(await dialog({ title: "Turn off this link?", text: "Anyone who opens it will see that it's no longer available. You can always create a new link.", confirm: "Turn off", danger: true }))) return true;
      const r = await run(sb.from("vault_shares").update({ revoked_at: new Date().toISOString() }).eq("id", id).select().single());
      if (r.error) { toastError(errText(r.error)); return true; }
      Object.assign(vault.shares.find(s => s.id === id) || {}, r.data); rerenderSheet(); rerenderView(); toast("Link turned off"); return true;
    }
  }
  return false;
}
export function handleDocsChange(e) {
  const id = e.target.id;
  if (id !== "rg-sec" && id !== "rg-ent") return false;
  const keep = readForm(); const files = $("rg-file") && $("rg-file").files;
  ctx.entity = keep.entity_id; ctx.section = keep.section; ctx.type = DOC_TYPES[keep.section] ? DOC_TYPES[keep.section][0] : null; ctx.person = keep.person_name || "";
  const fm = $("regForm"); if (!fm) return true;
  const foot = fm.querySelector(".sheet-foot").outerHTML;
  const pseudo = ctx.docId ? { ...docById(ctx.docId), ...keep, doc_type: ctx.type } : null;
  fm.innerHTML = form(pseudo) + foot;
  if (!ctx.docId && files && files.length && $("rg-file")) { try { $("rg-file").files = files; } catch (err) {} }
  for (const [k, i] of [["title", "rg-title"], ["ref_no", "rg-ref"], ["issue_date", "rg-issue"], ["expiry_date", "rg-expiry"], ["notes", "rg-notes"]]) if ($(i) && keep[k]) $(i).value = keep[k];
  return true;
}
export function handleDocsInput(e, keepFocus) {
  if (e.target.id !== "reg-q") return false;
  state.ui.regQ = e.target.value; keepFocus("reg-q"); return true;
}
export async function handleDocsSubmit(form) {
  if (form.id === "regForm") { await submitDoc(); return true; }
  if (form.id === "shareForm") { await submitShare(); return true; }
  if (form.id === "vnForm") { await submitName(form); return true; }
  return false;
}
