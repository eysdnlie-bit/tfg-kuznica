/* TFG Companion: offline shell and explicitly downloaded catalog. */
const SHELL='tfg-companion-shell-v1';
const DATA='tfg-companion-offline-0.13.18-v1';
const ROOT=new URL('./',self.location.href);
const INDEX=new URL('index.html',ROOT).href;
const DATA_ROOT=new URL('emi-data/0.13.18/',ROOT).href;
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(SHELL);
  const response=await fetch(INDEX,{cache:'reload'});
  if(!response.ok)throw Error('Shell HTTP '+response.status);
  await cache.put(INDEX,response);
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method!=='GET'||url.origin!==ROOT.origin)return;
  if(request.mode==='navigate'&&(url.pathname===ROOT.pathname||url.pathname===new URL(INDEX).pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(SHELL);
      try{
        const response=await fetch(request);
        if(response.ok){try{await cache.put(INDEX,response.clone())}catch{}return response}
        const saved=await cache.match(INDEX);
        return saved||response;
      }catch(e){const saved=await cache.match(INDEX);if(saved)return saved;throw e}
    })());return;
  }
  if(url.href.startsWith(DATA_ROOT)){
    if(url.href===DATA_ROOT+'forge-icons.json'&&request.cache==='reload')return;
    event.respondWith((async()=>{
      const cache=await caches.open(DATA);
      return (await cache.match(request,{ignoreSearch:true}))||fetch(request);
    })());
  }
});
