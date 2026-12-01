/* TFG Kuznica: offline shell and explicitly downloaded catalog. */
const SHELL='tfg-companion-shell-v2';
const DATA='tfg-companion-offline-0.13.18-v1';
const QUESTS='tfg-progression-0.13.18-v1';
const QUEST_VIEW='tfg-progression-view-v2';
const ROOT=new URL('./',self.location.href);
const INDEX=new URL('index.html',ROOT).href;
const DATA_ROOT=new URL('emi-data/0.13.18/',ROOT).href;
const QUEST_ROOT=new URL('assets/progression/',ROOT).href;
const QUEST_DATA=QUEST_ROOT+'data/';
const QUEST_VIEW_ASSETS=[
  ...['data','dependencies','graph','geometry','integration','planner','priorities','progress','renderer','sprites','ui','search-index','compute','compute-worker'].map(name=>name+'.mjs'),
  'style.css','data/sprite-index.json','data/search-index.json','data/description-index.json',
];
const SHELL_ASSETS=[
  ...['tokens.css','base.css','tools.css','forge.css','layout.css','home.css','refinements.css'].map(file=>'assets/design/'+file),
  ...['navigation.mjs','terminal.mjs','search.mjs','preferences.mjs'].map(file=>'assets/ui/'+file),
  ...['favicon.svg','mark.svg','logo.svg','icons.svg','manifest.webmanifest','icon-192.png','icon-512.png','workshop.webp'].map(file=>'assets/brand/'+file),
  'assets/forge/recipes.js','assets/forge/model.js','assets/forge/instruction.js',
  'assets/localization/data.js','assets/localization/ru.js',
  ...['icons.js','icons.webp','metals.json','metals.mjs','style.css'].map(file=>'assets/craft-plan/'+file),
  ...['data.json','icons.webp','model.mjs','style.css','ui.mjs'].map(file=>'assets/cooking/'+file),
  ...['data.json','icons.png','style.css','ui.mjs','optimizer.mjs','worker.mjs'].map(file=>'assets/alloys/'+file),
].map(path=>new URL(path,ROOT).href);
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(SHELL);
  await cache.addAll([INDEX,...SHELL_ASSETS].map(url=>new Request(url,{cache:'reload'})));
  // Adopt the new map for clients that already have book data available offline.
  // The downloaded chapters and EMI use their current, independent caches.
  if(await (await caches.open(QUESTS)).match(QUEST_DATA+'book.json')){
    const view=await caches.open(QUEST_VIEW);
    await view.addAll(QUEST_VIEW_ASSETS.map(file=>new Request(QUEST_ROOT+file,{cache:'reload'})));
    const spriteIndex=await (await view.match(QUEST_DATA+'sprite-index.json')).json();
    await view.addAll(spriteIndex.pages.map(file=>new Request(QUEST_DATA+file,{cache:'reload'})));
  }
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  await caches.delete('tfg-companion-shell-v1');
  await self.clients.claim();
})()));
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
  if(SHELL_ASSETS.includes(url.href)){
    event.respondWith((async()=>{
      const cache=await caches.open(SHELL);
      try{
        const response=await fetch(request);
        if(response.ok){
          try{await cache.put(request,response.clone())}catch{}
          return response;
        }
        return (await cache.match(request))||response;
      }catch(error){
        const saved=await cache.match(request);
        if(saved)return saved;
        throw error;
      }
    })());return;
  }
  if(url.href.startsWith(QUEST_ROOT)){
    event.respondWith((async()=>{
      const relative=url.href.slice(QUEST_ROOT.length);
      const viewAsset=QUEST_VIEW_ASSETS.includes(relative)||relative.startsWith('data/sprites/');
      const cache=await caches.open(viewAsset?QUEST_VIEW:QUESTS);
      const saved=await cache.match(request);
      if(relative.startsWith('data/')&&saved)return saved;
      try{
        const response=await fetch(request);
        if(response.ok){try{await cache.put(request,response.clone())}catch{}return response}
        return saved||response;
      }catch(error){if(saved)return saved;throw error}
    })());return;
  }
  if(url.href.startsWith(DATA_ROOT)){
    if(url.href===DATA_ROOT+'forge-icons.json'&&request.cache==='reload')return;
    event.respondWith((async()=>{
      const cache=await caches.open(DATA);
      const saved=await cache.match(request,{ignoreSearch:true});
      if(saved)return saved;
      const questSprites=await (await caches.open(QUESTS)).match(request,{ignoreSearch:true});
      return questSprites||fetch(request);
    })());
  }
});
