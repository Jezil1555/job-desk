// Public share page (/s.html?t=<token>): asks the vault-share edge function for the document behind the token
// and shows View / Download (10-minute signed links). No sign-in, no app code, nothing stored in the browser.
(function () {
  const $ = id => document.getElementById(id);
  const show = id => { ["loading", "doc", "gone"].forEach(x => $(x).classList.toggle("hide", x !== id)); };
  const kb = n => !n ? "" : n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " KB" : (n / 1048576).toFixed(1) + " MB";
  const gone = (text) => { if (text) $("g-text").textContent = text; show("gone"); document.title = "Link not available · J. Desk"; };
  const token = new URLSearchParams(location.search).get("t") || "";
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return gone("This link is incomplete. Check that you copied all of it.");
  const cfg = window.JOBDESK_CONFIG || {};
  fetch(`${cfg.supabaseUrl}/functions/v1/vault-share?t=${encodeURIComponent(token)}`, { headers: { apikey: cfg.supabaseKey || "" } })
    .then(r => r.json().catch(() => ({})).then(j => ({ ok: r.ok, j })))
    .then(({ ok, j }) => {
      if (!ok || j.status !== "ok") return gone(j.status === "expired" && j.shared_by ? `This link has expired or was turned off by ${j.shared_by}.` : null);
      $("d-title").textContent = j.title;
      $("d-meta").textContent = [j.entity, j.doc_type, kb(j.size_bytes)].filter(Boolean).join(" · ");
      $("d-by").textContent = $("d-by2").textContent = j.shared_by;
      $("d-kind").textContent = /pdf/.test(j.mime_type || "") ? "PDF" : "IMG";
      $("d-view").href = j.view_url;
      $("d-dl").href = j.download_url;
      document.title = `${j.title} · shared via J. Desk`;
      show("doc");
    })
    .catch(() => gone("Couldn't reach J. Desk. Check your connection and refresh."));
})();
