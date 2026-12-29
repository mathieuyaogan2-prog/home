const CACHE_NAME='ht-pwa-v4';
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
 if(request.mode==='navigate'){
  event.respondWith((async()=>{
   try{
    const response=await fetch(request);
    if(response.ok){const cache=await caches.open(CACHE_NAME);cache.put(request,response.clone());}
    return response;
   }catch{
    return (await caches.match(request))||(await caches.match('/offline.html'))||(await caches.match('/'));
   }
  })());
  return;
 }
 event.respondWith((async()=>{
  const cached=await caches.match(request);
  const network=fetch(request).then(async response=>{
   if(response.ok&&response.type==='basic'){
    const cache=await caches.open(CACHE_NAME);await cache.put(request,response.clone());
   }
   return response;
  }).catch(()=>null);
  if(cached){event.waitUntil(network.then(()=>undefined));return cached;}
  return (await network)||(await caches.match('/offline.html'));
 })());
});