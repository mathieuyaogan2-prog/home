const CACHE_NAME='ht-pwa-v11';
const CORE_ASSETS=['/','/offline.html','/manifest.webmanifest','/brand-icon.svg','/pwa-icon.svg','/pwa-icon-maskable.svg','/lottery-machine.svg','/lonato-logo.svg'];

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    await Promise.all(CORE_ASSETS.map(path=>cache.add(path).catch(()=>null)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const keys=await caches.keys();
    await Promise.all(keys.filter(key=>key!==CACHE_NAME).map(key=>caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET')return;
  const url=new URL(request.url);
  if(url.origin!==self.location.origin)return;

  event.respondWith((async()=>{
    try{
      const response=await fetch(request);
      if(response.ok && response.type==='basic'){
        const cache=await caches.open(CACHE_NAME);
        await cache.put(request,response.clone());
      }
      return response;
    }catch{
      const cached=await caches.match(request);
      if(cached)return cached;
      if(request.mode==='navigate')return (await caches.match('/offline.html'))||(await caches.match('/'));
      return new Response('Ressource indisponible hors connexion.',{status:503,headers:{'Content-Type':'text/plain; charset=utf-8'}});
    }
  })());
});