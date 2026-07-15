const CACHE = "offline-ai-chat-v2";

const PRECACHE = ["./", "./index.html", "./style.css", "./app.js"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  const isLocal = url.origin === self.location.origin;

  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      if (isLocal) {
        // ไฟล์โปรเจกต์: ดึงจากเน็ตเวิร์กก่อน เห็นแก้ล่าสุด เผื่อออฟไลน์ค่อยใช้แคช
        try {
          const res = await fetch(req);
          cache.put(req, res.clone()).catch(() => {});
          return res;
        } catch (err) {
          const cached = await cache.match(req);
          if (cached) return cached;
          throw err;
        }
      }

      // ไฟล์ CDN/โมเดล: ใช้แคชก่อน (ออฟไลน์) ไม่มีค่อยดึงเน็ตเวิร์กแล้วแคช
      const cached = await cache.match(req);
      if (cached) return cached;

      try {
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone()).catch(() => {});
        }
        return res;
      } catch (err) {
        if (cached) return cached;
        throw err;
      }
    })
  );
});
