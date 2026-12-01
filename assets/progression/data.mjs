import {makeGraph} from './graph.mjs';
import {compute} from './compute.mjs';
import {searchBook,plainTitle} from './search-index.mjs';
import {loadSprites,spriteFiles} from './sprites.mjs';
const root=new URL('./data/',import.meta.url);
const requests=new Map(),chapterLimit=4;
function read(file){
  if(requests.has(file)){
    const value=requests.get(file);
    requests.delete(file);
    requests.set(file,value);
  }else{
    requests.set(file,fetch(new URL(file,root)).then(response=>{
      if(!response.ok)throw Error('Не удалось загрузить '+file);
      return response.json();
    }).catch(error=>{requests.delete(file);throw error}));
    const chapters=[...requests.keys()].filter(key=>key.startsWith('chapters/'));
    if(chapters.length>chapterLimit)requests.delete(chapters[0]);
  }
  return requests.get(file);
}
let graph;
export function loadGraph(){
  if(!graph)graph=read('book.json').then(book=>{
    if(book.version!=='0.13.18'||book.commit!=='a51824514af63ada07fcfd162ef85b3b9840c103')throw Error('Версия книги не совпала');
    return makeGraph(book);
  }).catch(error=>{graph=null;throw error});
  return graph;
}
export function loadChapter(graph,id){
  if(!graph.chapters.has(id))throw Error('Неизвестная глава');
  return read('chapters/'+id+'.json');
}
export {plainTitle};
export async function searchQuests(graph,query,state=null,status='',signal){
  const term=query.trim();
  if(!term&&!status)return [];
  const ids=!term?[...graph.quests.keys()]:
    /^[a-f0-9]{16}$/i.test(term)?[term.toUpperCase()]:
    typeof Worker==='function'?await compute('search',{query:term},signal):await searchBook(term);
  return ids.filter(id=>!status||status===state?.get(id)?.status).map(id=>graph.quests.get(id)).filter(Boolean);
}

export async function cacheQuestBook(graph,progress=()=>{}){
  if(typeof caches==='undefined')throw Error('Браузер не предоставляет офлайн-хранилище.');
  const bookCache=await caches.open('tfg-progression-0.13.18-v1');
  const viewCache=await caches.open('tfg-progression-view-v2');
  await loadSprites();
  const scripts=['data','dependencies','graph','geometry','integration','planner','priorities','progress','renderer','sprites','ui','search-index','compute','compute-worker'];
  const viewFiles=[...scripts.map(name=>'../'+name+'.mjs'),'../style.css','search-index.json','description-index.json',...spriteFiles()];
  const bookFiles=['book.json',...[...graph.chapters.keys()].map(id=>'chapters/'+id+'.json'),...Object.values(graph.book.images),...Object.values(graph.book.itemSprites||{})];
  const files=[...viewFiles.map(file=>[viewCache,file]),...bookFiles.map(file=>[bookCache,file])];
  let done=0;
  for(let i=0;i<files.length;i+=5){
    await Promise.all(files.slice(i,i+5).map(([cache,file])=>cache.add(new URL(file,root)).then(()=>progress(++done,files.length))));
  }
}
