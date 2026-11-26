// J. Desk service worker: offline app shell + phone push notifications.
const CACHE = "jdesk-v47";
const SHELL = [
  "/", "/index.html", "/styles.css", "/config.js", "/manifest.webmanifest",
  "/js/main.js", "/js/util.js", "/js/logic.js", "/js/insights.js", "/js/finance.js", "/js/finapi.js", "/js/smart.js", "/js/assist.js", "/js/partners.js", "/js/xlsx.js", "/js/registry.js", "/js/api.js", "/js/store.js", "/js/ui.js",
  "/js/sheets/task.js", "/js/sheets/capture.js", "/js/sheets/forms.js", "/js/sheets/knowledge.js", "/js/sheets/finforms.js", "/js/sheets/partnerforms.js", "/js/sheets/assist.js",
  "/js/views/home.js", "/js/views/tasks.js", "/js/views/wall.js", "/js/views/workspaces.js", "/js/views/other.js", "/js/views/notes.js", "/js/views/goals.js", "/js/views/reports.js", "/js/views/finance.js", "/js/views/partners.js", "/js/views/intercompany.js", "/js/views/production.js", "/js/views/fx.js", "/js/views/setup.js", "/js/views/personal.js", "/js/views/integrations.js", "/js/views/simple.js", "/js/views/simpleio.js", "/js/views/investors.js", "/js/views/quicktodo.js", "/js/views/docs.js",
  "/icons/icon-192.png", "/icons/logo.svg", "/icons/icon-512.png", "/icons/apple-touch-icon.png", "/icons/favicon-32.png",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js"
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET") return;
  if (url.hostname.endsWith("supabase.co")) return; // data always goes to the network
  const isShell = url.origin === location.origin || url.hostname === "cdn.jsdelivr.net" || url.hostname.includes("fonts.g");
  if (!isShell) return;
  e.respondWith(
    fetch(url.origin === location.origin ? new Request(e.request, { cache: "no-cache" }) : e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then(r => r || caches.match("/index.html")))
  );
});

self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: "J. Desk", body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "J. Desk", {
    body: d.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: d.tag || undefined,
    renotify: !!d.tag,
    data: { url: d.url || "/" }
  }));
});

self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/";
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).origin === location.origin) {
        await c.focus();
        c.postMessage({ type: "open", url });
        return;
      }
    }
    await self.clients.openWindow(url);
  })());
});
