// Service-worker snippet for Team 1 (PWA) — Web Share Target for Smart Toll statements.
// 1) manifest.json: merge webShareTargetManifest() output (action "/smart-toll/share-target").
// 2) add this handler to the PWA service worker. The SW only stashes the shared files in Cache Storage
//    and opens the app; parsing happens in the page with SmartStatementEngine (on device, no upload).
// NOTE: example only — Team 2 does not modify the PWA. Needs an installed PWA (Chrome Android 76+).
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || url.pathname !== '/smart-toll/share-target') return;
  event.respondWith((async () => {
    const form = await event.request.formData();
    const cache = await caches.open('dashx-smarttoll-share');
    const files = form.getAll('files').filter((f) => typeof f !== 'string');
    await Promise.all(files.map((f, i) => cache.put(`/smart-toll/shared/${Date.now()}-${i}`, new Response(f, { headers: { 'x-name': encodeURIComponent(f.name), 'content-type': f.type } }))));
    const text = form.get('text');
    if (text) await cache.put(`/smart-toll/shared/${Date.now()}-text`, new Response(text, { headers: { 'x-name': 'shared-text.txt', 'content-type': 'text/plain' } }));
    return Response.redirect('/?smart-toll-import=shared', 303);
  })());
});

// In the page (after load), when ?smart-toll-import=shared:
//   const cache = await caches.open('dashx-smarttoll-share');
//   const files = await Promise.all((await cache.keys()).map(async (req) => { const r = await cache.match(req);
//     return { name: decodeURIComponent(r.headers.get('x-name')), mime: r.headers.get('content-type'), bytes: new Uint8Array(await r.arrayBuffer()), source: 'web-share' }; }));
//   const result = await statementEngine.importFiles(files);
//   for (const req of await cache.keys()) await cache.delete(req);   // never keep shared files
