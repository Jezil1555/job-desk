// Public share links for the document vault.
// GET /functions/v1/vault-share?t=<token> → document title, who shared it, and two 10-minute signed links
// (view inline, download as attachment) for that one file. Unknown token → 404; revoked or expired → status "expired".
// Deployed with verify_jwt = false (people opening a WhatsApp link aren't signed in). The token is the only credential;
// the service role is used only to call vault_share_resolve() and to sign that one file's URL.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, OPTIONS", "access-control-allow-headers": "content-type, apikey, authorization" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "GET") return json({ error: "method not allowed" }, 405);
  const url = new URL(req.url);
  const token = url.searchParams.get("t") || "";
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(token)) return json({ status: "not_found" }, 404);
  const { data, error } = await supabase.rpc("vault_share_resolve", { p_token: token, p_count: url.searchParams.get("count") !== "0" });
  if (error) { console.error("vault-share", error.message); return json({ error: "server error" }, 500); }
  if (!data) return json({ status: "not_found" }, 404);
  if (data.status !== "ok") return json({ status: "expired", shared_by: data.shared_by });

  const path = data.storage_path as string;
  const fileName = path.split("/").pop() || "document";
  const bucket = supabase.storage.from("vault");
  const [view, dl] = await Promise.all([bucket.createSignedUrl(path, 600), bucket.createSignedUrl(path, 600, { download: fileName })]);
  if (view.error || dl.error) { console.error("vault-share sign", (view.error || dl.error)!.message); return json({ error: "file unavailable" }, 500); }
  return json({
    status: "ok", title: data.title, doc_type: data.doc_type, entity: data.entity, shared_by: data.shared_by,
    mime_type: data.mime_type, size_bytes: data.size_bytes, file_name: fileName, shared_at: data.shared_at, expires_at: data.expires_at,
    view_url: view.data.signedUrl, download_url: dl.data.signedUrl,
  });
});
