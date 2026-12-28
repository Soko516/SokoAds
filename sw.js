const CACHE='sokoads-v4';
const APP_SHELL=['/','/index.html','/manifest.json','/icon.svg','/seller'];

self.addEventListener('install',event=>{
  event.waitUntil(
    caches.open(CACHE)
      .then(cache=>cache.addAll(APP_SHELL))
      .then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate',event=>{
  event.waitUntil(
    caches.keys()
      .then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))))
      .then(()=>self.clients.claim())
  );
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET') return;

  const url=new URL(request.url);
  if(url.origin!==self.location.origin) return;

  // Never cache APIs, owner pages, payment callbacks, or payment status.
  if(url.pathname.startsWith('/api/') ||
     url.pathname==='/owner' ||
     url.pathname.startsWith('/uploads/')) {
    event.respondWith(fetch(request,{cache:'no-store'}));
    return;
  }

  // Network-first for the app shell so deployments become visible immediately.
  event.respondWith(
    fetch(request).then(response=>{
      if(response.ok && (url.pathname==='/' ||
          url.pathname==='/index.html' ||
          url.pathname==='/manifest.json' ||
          url.pathname==='/icon.svg')) {
        const copy=response.clone();
        caches.open(CACHE).then(cache=>cache.put(request,copy));
      }
      return response;
    }).catch(()=>caches.match(request))
  );
});
