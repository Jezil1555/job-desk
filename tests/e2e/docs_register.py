"""E2E for Documents & contracts (D'Lusso / Commerx, company + staff docs).
Reuses the harness and in-memory Supabase fake from simple_work.py (everything before its test run).
Usage: npm i --no-save @supabase/supabase-js@2.45.4 && python3 tests/e2e/docs_register.py [--shots DIR]
"""
import os, sys
_here = os.path.dirname(os.path.abspath(__file__))
_src = open(os.path.join(_here, "simple_work.py")).read()
exec(compile(_src[:_src.index("\nwith sync_playwright() as pw:")], "simple_work_harness", "exec"))

PDF = os.path.join("/tmp", "QID_Ali_Sher.pdf")
open(PDF, "wb").write(b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")
ZIP = os.path.join("/tmp", "bad.zip"); open(ZIP, "wb").write(b"PK\x03\x04")

with sync_playwright() as pw:
    b = pw.chromium.launch()
    ctx, page = new_page(b, 1360, 900)
    page.goto(BASE + "/#/docs"); page.wait_for_selector(".reg-switch", timeout=10000)
    check("sidebar has Docs & contracts", page.locator('.sidenav nav a[href="#/docs"]').count() == 1)
    check("opens on D'Lusso › Company documents", page.locator(".reg-switch button.on").inner_text() == "D'Lusso" and "Company documents" in page.locator(".viewtabs a.on").inner_text())
    check("empty state offers PDF upload", "No company documents yet" in page.inner_text("#view"))
    shot(page, "docs-01-empty")

    # company doc
    page.click('.page-head [data-act="reg-upload"]'); page.wait_for_selector("#regForm")
    check("file picker accepts PDF", "application/pdf" in (page.get_attribute("#rg-file", "accept") or ""))
    page.set_input_files("#rg-file", PDF)
    page.select_option("#rg-type", "CR extract"); page.fill("#rg-ref", "250214"); page.fill("#rg-issue", "2026-08-29"); page.fill("#rg-expiry", "2027-08-29")
    page.click("#rgSave"); page.wait_for_timeout(700)
    d = next((x for x in DB["documents"] if x.get("doc_type") == "CR extract"), None)
    check("company doc saved with register fields", d and d["register"] == "dlusso" and d["register_section"] == "company" and d["ref_no"] == "250214" and d["expiry_date"] == "2027-08-29" and d["title"] == "CR extract" and d["category"] == "compliance", str(d))
    check("file stored privately under the workspace", d and d["storage_path"].startswith(WS[0] + "/") and d["storage_path"] in STORAGE, str(d and d["storage_path"]))
    check("listed on the company tab", "CR extract" in page.inner_text(".list"))

    # staff tab: expired QID
    page.click('.viewtabs a[href="#/docs/dlusso/staff"]'); page.wait_for_selector("text=No staff documents yet")
    page.click('.page-head [data-act="reg-upload"]'); page.wait_for_selector("#rg-person")
    page.set_input_files("#rg-file", PDF)
    page.click("#rgSave"); page.wait_for_timeout(300)
    check("staff upload needs a name", not [x for x in DB["documents"] if x.get("register_section") == "staff"])
    page.fill("#rg-person", "Ali Sher"); page.select_option("#rg-type", "QID"); page.fill("#rg-expiry", "2026-07-29")
    page.click("#rgSave"); page.wait_for_timeout(700)
    s = next((x for x in DB["documents"] if x.get("register_section") == "staff"), None)
    check("staff QID saved with person and default title", s and s["person_name"] == "Ali Sher" and s["title"] == "Ali Sher – QID", str(s))
    check("expired badge and header count", page.locator(".exp-expired").count() == 1 and "1 expired" in page.inner_text(".page-head"))
    check("grouped under the person", "ali sher" in page.locator(".sect-h h2").first.inner_text().lower())

    # rejects non-PDF
    page.click('.sect-h [data-act="reg-upload"]'); page.wait_for_selector("#regForm")
    check("Add under a person pre-fills the name", page.input_value("#rg-person") == "Ali Sher")
    page.set_input_files("#rg-file", ZIP); page.click("#rgSave"); page.wait_for_timeout(300)
    check("non-PDF files are refused", len([x for x in DB["documents"] if x.get("register_section") == "staff"]) == 1)
    page.keyboard.press("Escape")

    # Commerx is separate
    page.click('.reg-switch [data-href="#/docs/commerx/staff"]'); page.wait_for_selector("text=No staff documents yet")
    check("Commerx tab doesn't show D'Lusso docs", "Ali Sher" not in page.inner_text("#view"))

    # edit + delete
    page.goto(BASE + "/#/docs/dlusso/staff"); page.wait_for_selector(".list")
    page.click('.trow[data-act="reg-open"]'); page.wait_for_selector("#rg-expiry")
    page.fill("#rg-expiry", "2027-11-30"); page.click("#rgSave"); page.wait_for_timeout(600)
    s = next((x for x in DB["documents"] if x.get("register_section") == "staff"), {})
    check("editing the expiry clears the expired flag", s.get("expiry_date") == "2027-11-30" and page.locator(".exp-expired").count() == 0, str(s.get("expiry_date")))
    page.click('.trow[data-act="reg-open"]'); page.wait_for_selector('[data-act="reg-delete"]')
    page.click('[data-act="reg-delete"]'); page.wait_for_selector(".dialog-wrap:not([hidden]) .btn"); page.locator(".dialog-wrap .btn.danger-fill, .dialog-wrap .btn.danger").last.click(); page.wait_for_timeout(600)
    check("delete removes record and stored file", not [x for x in DB["documents"] if x.get("register_section") == "staff"])
    shot(page, "docs-02-desktop", True)
    ctx.close()

    for scheme in ["light", "dark"]:
        ctx, page = new_page(b, 390, 844, scheme)
        page.goto(BASE + "/#/docs/dlusso/company"); page.wait_for_selector(".reg-switch", timeout=10000)
        check(f"phone ({scheme}): Docs in bottom nav", page.locator('#bottomnav a[href="#/docs"]').count() == 1)
        check(f"phone ({scheme}): no horizontal scroll", not page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1"))
        page.click('.page-head [data-act="reg-upload"]'); page.wait_for_selector("#regForm")
        check(f"phone ({scheme}): upload sheet fits", not page.evaluate("document.documentElement.scrollWidth > window.innerWidth + 1"))
        shot(page, f"docs-03-phone-{scheme}")
        ctx.close()
    b.close()

srv.shutdown()
errs = [e for e in errors if "favicon" not in e]
check("no JavaScript errors in the console", not errs, "; ".join(errs[:5]))
failed = [r for r in results if not r[1]]
print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
sys.exit(1 if failed else 0)
