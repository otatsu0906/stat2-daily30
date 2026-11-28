// オフライン対応：電波があれば最新版を取りに行き、なければ保存しておいた版を使う
const CACHE = "stat2-v4";
const ASSETS = [
  "index.html",
  "style.css",
  "js/stats.js",
  "js/content.js",
  "js/drills.js",
  "js/photos.js",
  "js/app.js",
  "manifest.webmanifest",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/apple-touch-icon.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== self.location.origin) return;
  // 保存のキーは「?」以降を外したURL（ページ本体は index.html にまとめる）
  const url = new URL(req.url);
  const key = req.mode === "navigate" ? new URL("index.html", self.registration.scope).href : url.origin + url.pathname;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      // 電波があるときは毎回サーバーに最新版かを確かめる（変わっていなければ通信はごくわずか）。
      // 電波が弱い車内で待たされないよう、3秒で保存済みの版に切り替える
      let res = await Promise.race([
        fetch(req.url, { cache: "no-cache", credentials: "same-origin" }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
      ]);
      // Safari はリダイレクトを経た応答をページとして受け付けないので、作り直して返す
      if (res.redirected) res = new Response(await res.blob(), { status: res.status, statusText: res.statusText, headers: res.headers });
      if (res.ok) cache.put(key, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(key);
      if (hit) return hit;
      throw err;
    }
  })());
});
