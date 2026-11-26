"""E2E for Documents & contracts (private vault per login: entities with company/staff docs, personal categories,
share links, public share page, one-time move of older register docs). Reuses the in-memory Supabase fake from
simple_work.py, extended here for the `vault` bucket, file download and the vault-share function.
Usage: npm i --no-save @supabase/supabase-js@2.45.4 && python3 tests/e2e/docs_register.py [--shots DIR]
"""
import os, sys
_here = os.path.dirname(os.path.abspath(__file__))
_src = open(os.path.join(_here, "simple_work.py")).read()
_src = _src[:_src.index("\nwith sync_playwright() as pw:")]
_src = _src.replace("(documents|finance|investor)", "(documents|finance|investor|vault)")
_src = _src.replace('if path in ("/storage/v1/object/documents", "/storage/v1/object/finance")', 'if path in ("/storage/v1/object/documents", "/storage/v1/object/finance", "/storage/v1/object/vault")')
_src = _src.replace('    if m_up and req.method == "POST":', '''    if m_up and req.method == "GET":
        key = unquote(m_up.group(2))
        if key not in STORAGE: return reply({"statusCode": "404", "message": "Object not found"}, 400)
        return route.fulfill(status=200, content_type="application/pdf", body=b"%PDF-1.4 legacy")
    if path.startswith("/functions/v1/vault-share"): return VAULT_SHARE(route, qs, reply)
    if m_up and req.method == "POST":''')
_src = _src.replace('                if table == "documents": it = {"tags": [], "deleted_at": None, "category": "other", **it}',
  '''                if table == "documents": it = {"tags": [], "deleted_at": None, "category": "other", **it}
                if table.startswith("vault_"): it = {"owner_id": ME, **it}
                if table == "vault_shares": it = {"token": uuid.uuid4().hex, "revoked_at": None, "view_count": 0, "expires_at": None, **it}
                if table == "vault_docs" and not it.get("storage_path", "").startswith(ME + "/"): return err("new row violates check constraint vault_docs_path_owner")''')
exec(compile(_src, "simple_work_harness", "exec"))

def VAULT_SHARE(route, qs, reply):
    t = qs.get("t", [""])[0]
    s = next((x for x in DB.get("vault_shares", []) if x["token"] == t), None)
    if not s: return reply({"status": "not_found"}, 404)
    if s.get("revoked_at"): return reply({"status": "expired", "shared_by": s["shared_by"]})
    d = next(x for x in DB["vault_docs"] if x["id"] == s["doc_id"]); s["view_count"] += 1
    e = next((x for x in DB["vault_entities"] if x["id"] == d.get("entity_id")), {})
    return reply({"status": "ok", "title": d["title"], "doc_type": d.get("doc_type"), "entity": e.get("name"), "shared_by": s["shared_by"], "mime_type": d.get("mime_type"),
                  "size_bytes": d.get("size_bytes"), "view_url": "https://x.supabase.co/storage/v1/object/sign/vault/a?token=v", "download_url": "https://x.supabase.co/storage/v1/object/sign/vault/a?token=d&download=a.pdf"})

PDF = "/tmp/QID_Ali_Sher.pdf"; open(PDF, "wb").write(b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
ZIP = "/tmp/bad.zip"; open(ZIP, "wb").write(b"PK\x03\x04")
OTHER = "99999999-9999-4999-8999-999999999999"
# an older register document (shared-workspace era) waiting to be moved, and someone else's vault rows that must never show
LEG = {"id": "1e9a0000-0000-4000-8000-000000000001", "workspace_id": WS[0], "title": "CR extract", "kind": "file", "storage_path": WS[0] + "/x/DLusso_CR.pdf", "mime_type": "application/pdf",
       "size_bytes": 1234, "category": "compliance", "tags": [], "notes": None, "created_by": ME, "created_at": iso(now), "deleted_at": None, "url": None,
       "register": "dlusso", "register_section": "company", "doc_type": "CR extract", "person_name": None, "ref_no": "250214", "issue_date": "2026-08-29", "expiry_date": "2027-08-29"}
DB["documents"].append(LEG); STORAGE[LEG["storage_path"]] = 1234
DB["vault_entities"] = [{"id": "e0000000-0000-4000-8000-0000000000ff", "owner_id": OTHER, "name": "Someone Else LLC", "sort": 0, "created_at": iso(now)}]
DB["vault_categories"] = []; DB["vault_docs"] = []; DB["vault_shares"] = []
# RLS: the fake has no row security, so emulate "owner only" on reads of vault tables
_orig = handle
def handle(route):
    u = urlparse(route.request.url)
    if route.request.method == "GET" and "/rest/v1/vault_" in u.path:
        t = u.path.split("/rest/v1/")[1]
        return route.fulfill(status=200, content_type="application/json", body=json.dumps([r for r in DB[t] if r.get("owner_id") == ME]))
    return _orig(route)

with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page = new_page(b, 1360, 900)
    page.goto(BASE + "/#/docs"); page.wait_for_selector(".page-head h1", timeout=10000)
    page.wait_for_timeout(1500)
    check("sidebar has Docs & contracts", page.locator('.sidenav nav a[href="#/docs"]').count() == 1)
    check("older register doc moved into the vault under a D'Lusso entity",
          any(d["title"] == "CR extract" and d["storage_path"].startswith(ME + "/") for d in DB["vault_docs"]) and any(e["name"] == "D'Lusso" and e["owner_id"] == ME for e in DB["vault_entities"]), str(DB["vault_docs"]))
    check("old shared-workspace copy and file removed", not any(d["id"] == LEG["id"] for d in DB["documents"]) and LEG["storage_path"] not in STORAGE)
    check("another login's entity is never shown", "Someone Else" not in page.inner_text("#view"))
    check("home says only you can see these", "only you can see these" in page.inner_text(".page-head"))
    shot(page, "vault-01-home")

    # new entity
    page.click('.page-head [data-act="vd-new-entity"]'); page.wait_for_selector("#vn-name")
    page.fill("#vn-name", "d'lusso"); page.click("#vnSave"); page.wait_for_timeout(300)
    check("duplicate entity name refused", len([e for e in DB["vault_entities"] if e["owner_id"] == ME]) == 1)
    page.fill("#vn-name", "Commerx"); page.click("#vnSave"); page.wait_for_selector(".viewtabs")
    cx = next(e for e in DB["vault_entities"] if e["name"] == "Commerx")
    check("entity created and opened on Company documents", f"#/docs/e/{cx['id']}/company" in page.url and "Company documents" in page.locator(".viewtabs a.on").inner_text())

    # staff upload under D'Lusso
    dl = next(e for e in DB["vault_entities"] if e["name"] == "D'Lusso" and e["owner_id"] == ME)
    page.goto(BASE + f"/#/docs/e/{dl['id']}/staff"); page.wait_for_selector("text=No staff documents yet")
    page.click('.page-head [data-act="vd-upload"]'); page.wait_for_selector("#rg-person")
    page.set_input_files("#rg-file", ZIP); page.fill("#rg-person", "Ali Sher"); page.click("#rgSave"); page.wait_for_timeout(300)
    check("non-PDF refused", not [d for d in DB["vault_docs"] if d["section"] == "staff"])
    page.set_input_files("#rg-file", PDF); page.select_option("#rg-type", "QID"); page.fill("#rg-expiry", "2026-07-29")
    page.click("#rgSave"); page.wait_for_timeout(700)
    s = next((d for d in DB["vault_docs"] if d["section"] == "staff"), None)
    check("staff QID saved privately under my folder", s and s["person_name"] == "Ali Sher" and s["title"] == "Ali Sher – QID" and s["storage_path"].startswith(ME + "/") and s["storage_path"] in STORAGE, str(s))
    check("expired flag shown", page.locator(".exp-expired").count() >= 1)

    # personal category + upload
    page.goto(BASE + "/#/docs"); page.wait_for_selector(".page-head")
    page.click('.page-head [data-act="vd-new-cat"]'); page.wait_for_selector("#vn-name"); page.fill("#vn-name", "Passports & IDs"); page.click("#vnSave")
    page.wait_for_selector("text=Upload a PDF and pick a category")
    page.click('.page-head [data-act="vd-upload"]'); page.wait_for_selector("#rg-cat")
    page.set_input_files("#rg-file", PDF); page.click("#rgSave"); page.wait_for_timeout(300)
    check("personal doc needs a name", not [d for d in DB["vault_docs"] if d["section"] == "personal"])
    page.fill("#rg-title", "Passport – Jezil"); page.click("#rgSave"); page.wait_for_timeout(700)
    p = next((d for d in DB["vault_docs"] if d["section"] == "personal"), None)
    cat = next(c for c in DB["vault_categories"] if c["name"] == "Passports & IDs")
    check("personal doc saved in the chosen category", p and p["category_id"] == cat["id"] and p["entity_id"] is None, str(p))

    # share
    page.goto(BASE + f"/#/docs/e/{dl['id']}/company"); page.wait_for_selector(".list")
    page.click('.trow[data-act="vd-open"]'); page.wait_for_selector('[data-act="vd-share"]')
    page.click('[data-act="vd-share"]'); page.wait_for_selector("#vs-name")
    page.fill("#vs-name", "Jezil Siddeek"); page.click("#vsSave"); page.wait_for_selector("#vs-url")
    sh = DB["vault_shares"][-1]; url = page.input_value("#vs-url")
    check("share link created with sender name", sh["shared_by"] == "Jezil Siddeek" and url.endswith("/s.html?t=" + sh["token"]), url)
    check("WhatsApp button present", page.locator('a[href^="https://wa.me/?text="]').count() == 1)
    shot(page, "vault-02-share")
    page.keyboard.press("Escape"); page.keyboard.press("Escape")

    # public page
    pub = b.new_context(viewport={"width": 390, "height": 844}, service_workers="block"); pp = pub.new_page()
    pp.on("pageerror", lambda e: errors.append("share pageerror: " + str(e)))
    pp.route(re.compile(r"https://fonts\.(googleapis|gstatic)\.com/.*"), lambda r: r.abort())
    pp.route(re.compile(r"https://.*\.supabase\.co/.*"), handle)
    pp.goto(url.replace("http://127.0.0.1", "http://127.0.0.1")); pp.wait_for_selector("#doc:not(.hide)", timeout=8000)
    txt = pp.inner_text("main")
    check("public page shows title, sender and vault note", "CR extract" in txt and "Shared by Jezil Siddeek" in txt and "J. Desk secure vault" in txt, txt[:200])
    check("view and download buttons link to signed URLs", "token=v" in (pp.get_attribute("#d-view", "href") or "") and "download=" in (pp.get_attribute("#d-dl", "href") or ""))
    check("create-account call to action", pp.locator('a[href="/?signup=1"]').count() == 1)
    check("public page: no horizontal scroll", not pp.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1"))
    shot(pp, "vault-03-public")

    # revoke → public page says unavailable
    page.click('.trow[data-act="vd-open"]'); page.wait_for_selector('[data-act="vd-share"]'); page.click('[data-act="vd-share"]'); page.wait_for_selector('[data-act="vs-revoke"]')
    page.click('[data-act="vs-revoke"]'); page.wait_for_selector(".dialog-wrap:not([hidden]) .btn"); page.locator(".dialog-wrap .btn.danger-fill, .dialog-wrap .btn.danger").last.click(); page.wait_for_timeout(500)
    check("link turned off", DB["vault_shares"][-1]["revoked_at"] is not None)
    pp.goto(url); pp.wait_for_selector("#gone:not(.hide)", timeout=8000)
    check("turned-off link shows 'not available' with the sharer", "turned off by Jezil Siddeek" in pp.inner_text("#gone"))
    pp.goto(BASE + "/s.html?t=bad"); pp.wait_for_selector("#gone:not(.hide)")
    check("malformed link handled", "incomplete" in pp.inner_text("#gone"))
    pub.close()

    # signup deep link
    so = b.new_context(viewport={"width": 390, "height": 844}, service_workers="block"); sp = so.new_page()
    sp.route("https://cdn.jsdelivr.net/**", lambda r: r.fulfill(path=UMD, content_type="application/javascript")); sp.route(re.compile(r"https://.*\.supabase\.co/.*"), handle)
    sp.goto(BASE + "/?signup=1"); sp.wait_for_selector("#authForm", timeout=8000)
    check("/?signup=1 opens Create account", sp.is_visible("#af-name") and "Create your account" in sp.inner_text("#authForm"))
    so.close()

    # delete
    page.goto(BASE + f"/#/docs/e/{dl['id']}/staff"); page.wait_for_selector(".list")
    page.click('.trow[data-act="vd-open"]'); page.wait_for_selector('[data-act="vd-delete"]'); page.click('[data-act="vd-delete"]')
    page.wait_for_selector(".dialog-wrap:not([hidden]) .btn"); page.locator(".dialog-wrap .btn.danger-fill, .dialog-wrap .btn.danger").last.click(); page.wait_for_timeout(600)
    check("delete removes record and file", not [d for d in DB["vault_docs"] if d["section"] == "staff"] and s["storage_path"] not in STORAGE)
    ctx.close()

    for scheme in ["light", "dark"]:
        ctx, page = new_page(b, 390, 844, scheme)
        page.goto(BASE + "/#/docs"); page.wait_for_selector(".vgrid", timeout=10000)
        check(f"phone ({scheme}): Docs in bottom nav", page.locator('#bottomnav a[href="#/docs"]').count() == 1)
        check(f"phone ({scheme}): no horizontal scroll", not page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1"))
        shot(page, f"vault-04-phone-{scheme}")
        ctx.close()
    b.close()

srv.shutdown()
errs = [e for e in errors if "favicon" not in e]
check("no JavaScript errors in the console", not errs, "; ".join(errs[:5]))
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
